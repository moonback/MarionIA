import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { appendImprovementAudit } from './repository.ts';
import { getImprovementSchedulerStatus } from './scheduler.ts';

type CandidateKind = 'prompt' | 'configuration' | 'strategy' | 'code';
type Artifact = { kind: CandidateKind; payload: Record<string, unknown> };

const parse = (value: string): any => { try { return JSON.parse(value); } catch { return null; } };
const forbiddenKey = /(?:secret|password|token|api.?key|credential|permission|authorization|safety|sandbox|kill.?switch|audit|database|filesystem|network)/i;

function validateArtifact(value: unknown, expectedKind: string): Artifact | string {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'L’artefact doit être un objet.';
  const artifact = value as Record<string, unknown>;
  if (artifact.kind !== expectedKind || !['prompt','configuration','strategy','code'].includes(String(artifact.kind))) {
    return 'Le type de l’artefact doit correspondre au type de l’expérience.';
  }
  if (!artifact.payload || typeof artifact.payload !== 'object' || Array.isArray(artifact.payload)) return 'Le contenu de l’artefact doit être un objet JSON.';
  const serialized = JSON.stringify(artifact.payload);
  if (Buffer.byteLength(serialized, 'utf8') > 32 * 1024) return 'L’artefact dépasse 32 Kio.';
  const inspect = (node: unknown, depth = 0): boolean => {
    if (depth > 8) return false;
    if (!node || typeof node !== 'object') return true;
    if (Array.isArray(node)) return node.length <= 100 && node.every(item => inspect(item, depth + 1));
    return Object.entries(node as Record<string, unknown>).every(([key, child]) =>
      key.length > 0 && key.length <= 100 && !forbiddenKey.test(key) &&
      (child === null || ['string','number','boolean','object'].includes(typeof child)) &&
      (typeof child !== 'number' || Number.isFinite(child)) && inspect(child, depth + 1));
  };
  if (!inspect(artifact.payload)) return 'L’artefact contient une clé interdite, une valeur invalide ou une structure trop profonde.';
  return { kind: artifact.kind as CandidateKind, payload: artifact.payload as Record<string, unknown> };
}

export function proposeImprovementCandidate(
  db: DatabaseSync, input: { experimentId: string; artifact: unknown }, now = new Date(),
): { candidateId: string; version: string; kind: CandidateKind } | string {
  const experiment = db.prepare('SELECT id,cycle_id,kind,status FROM improvement_experiments WHERE id=?')
    .get(input.experimentId) as any;
  if (!experiment || (experiment.status !== 'completed' && !(['prompt','strategy','configuration'].includes(experiment.kind) && experiment.status === 'queued'))) {
    return 'Une expérience terminée, ou un plan prompt/stratégie/configuration en attente, est obligatoire pour préparer son candidat.';
  }
  const scheduler = getImprovementSchedulerStatus(db, now);
  if (!scheduler.canRun) return scheduler.killSwitch ? 'Kill switch actif : proposition de candidat interdite.' : scheduler.paused ? 'Ordonnanceur en pause : proposition de candidat interdite.' : 'Budget global épuisé : proposition de candidat interdite.';
  if (db.prepare("SELECT 1 FROM improvement_evaluations WHERE experiment_id=?").get(input.experimentId)) {
    return 'Le candidat doit être figé avant son évaluation ; cette expérience a déjà été évaluée.';
  }
  if (db.prepare("SELECT 1 FROM improvement_candidates WHERE experiment_id=? AND status='proposed'").get(input.experimentId)) {
    return 'Un candidat est déjà proposé pour cette expérience.';
  }
  const validated = validateArtifact(input.artifact, experiment.kind);
  if (typeof validated === 'string') return validated;
  const version = `1.${Date.parse(now.toISOString())}`;
  const candidateId = randomUUID(), at = now.toISOString();
  db.exec('BEGIN');
  try {
    db.prepare(`INSERT INTO improvement_candidates
      (id,experiment_id,version,artifact_json,status,created_at,updated_at)
      VALUES (?,?,?,?, 'proposed',?,?)`).run(candidateId, input.experimentId, version, JSON.stringify(validated), at, at);
    appendImprovementAudit(db, experiment.cycle_id, 'candidate.proposed', {
      candidateId, experimentId: input.experimentId, kind: validated.kind, version,
    }, now);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return { candidateId, version, kind: validated.kind };
}

/**
 * "Adoption" only stages a version in the isolated improvement_settings namespace.
 * It never changes live application settings, prompts, permissions or runtime behavior.
 */
export function adoptImprovementCandidate(
  db: DatabaseSync, candidateId: string, now = new Date(),
): { deploymentId: string; candidateId: string; stagedKey: string } | string {
  const candidate = db.prepare(`SELECT c.id,c.experiment_id,c.version,c.artifact_json,c.status,
      e.cycle_id,e.kind,ev.passed,ev.candidate_sha256
    FROM improvement_candidates c
    JOIN improvement_experiments e ON e.id=c.experiment_id
    JOIN improvement_evaluations ev ON ev.experiment_id=e.id
    WHERE c.id=?`).get(candidateId) as any;
  if (!candidate || candidate.status !== 'proposed' || candidate.passed !== 1) return 'Candidat absent, déjà traité ou non évalué positivement.';
  const artifactHash = createHash('sha256').update(candidate.artifact_json, 'utf8').digest('hex');
  if (!candidate.candidate_sha256 || candidate.candidate_sha256 !== artifactHash) return 'L’artefact évalué ne correspond plus au candidat ; staging refusé.';
  if (candidate.kind === 'code') return 'Les candidats de code ne peuvent pas être adoptés automatiquement.';
  const scheduler = getImprovementSchedulerStatus(db, now);
  if (!scheduler.canRun) return scheduler.killSwitch ? 'Kill switch actif : staging interdit.' : scheduler.paused ? 'Ordonnanceur en pause : staging interdit.' : 'Budget global épuisé : staging interdit.';
  const active = db.prepare(`SELECT d.id FROM improvement_deployments d
    JOIN improvement_candidates c ON c.id=d.candidate_id
    JOIN improvement_experiments e ON e.id=c.experiment_id
    WHERE d.status='active' AND e.kind=?`).get(candidate.kind);
  if (active) return 'Une version de ce type est déjà active dans le laboratoire ; effectuez son rollback avant une nouvelle adoption.';
  const key = `candidate.active.${candidate.kind}`;
  const previous = db.prepare('SELECT value_json FROM improvement_settings WHERE key=?').get(key) as { value_json: string } | undefined;
  const snapshot = { key, existed: !!previous, previousValueJson: previous?.value_json ?? null };
  const deploymentId = randomUUID(), at = now.toISOString();
  db.exec('BEGIN');
  try {
    db.prepare('INSERT INTO improvement_settings (key,value_json,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at')
      .run(key, candidate.artifact_json, at);
    db.prepare(`INSERT INTO improvement_deployments
      (id,candidate_id,status,snapshot_json,deployed_at,rolled_back_at)
      VALUES (?,?,'active',?,?,NULL)`).run(deploymentId, candidateId, JSON.stringify(snapshot), at);
    db.prepare("UPDATE improvement_candidates SET status='adopted',updated_at=? WHERE id=? AND status='proposed'").run(at, candidateId);
    appendImprovementAudit(db, candidate.cycle_id, 'candidate.staged', {
      candidateId, deploymentId, kind: candidate.kind, version: candidate.version, key,
      liveRuntimeChanged: false,
    }, now);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return { deploymentId, candidateId, stagedKey: key };
}

export function rollbackImprovementDeployment(
  db: DatabaseSync, deploymentId: string, now = new Date(),
): { deploymentId: string; rolledBack: true } | string {
  const deployment = db.prepare(`SELECT d.id,d.candidate_id,d.status,d.snapshot_json,c.experiment_id,e.cycle_id,e.kind
    FROM improvement_deployments d JOIN improvement_candidates c ON c.id=d.candidate_id
    JOIN improvement_experiments e ON e.id=c.experiment_id WHERE d.id=?`).get(deploymentId) as any;
  if (!deployment || deployment.status !== 'active') return 'Déploiement introuvable ou déjà annulé.';
  const snapshot = parse(deployment.snapshot_json);
  const expectedKey = `candidate.active.${deployment.kind}`;
  if (!snapshot || snapshot.key !== expectedKey || typeof snapshot.existed !== 'boolean') return 'Snapshot de rollback invalide ; aucune modification effectuée.';
  const at = now.toISOString();
  db.exec('BEGIN');
  try {
    if (snapshot.existed && typeof snapshot.previousValueJson === 'string') {
      db.prepare('INSERT INTO improvement_settings (key,value_json,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at')
        .run(expectedKey, snapshot.previousValueJson, at);
    } else {
      db.prepare('DELETE FROM improvement_settings WHERE key=?').run(expectedKey);
    }
    db.prepare("UPDATE improvement_deployments SET status='rolled_back',rolled_back_at=? WHERE id=? AND status='active'").run(at, deploymentId);
    db.prepare("UPDATE improvement_candidates SET status='rolled_back',updated_at=? WHERE id=? AND status='adopted'").run(at, deployment.candidate_id);
    appendImprovementAudit(db, deployment.cycle_id, 'candidate.rolled_back', {
      candidateId: deployment.candidate_id, deploymentId, kind: deployment.kind, key: expectedKey,
      liveRuntimeChanged: false,
    }, now);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return { deploymentId, rolledBack: true };
}
