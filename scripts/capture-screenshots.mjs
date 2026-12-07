#!/usr/bin/env node
/**
 * Capture one desktop screenshot per MarionIA page.
 *
 * Prerequisites:
 *   npm install
 *   npm install -D playwright
 *   npx playwright install chromium
 *   npm run dev
 *
 * Usage:
 *   npm run screenshots
 *   npm run screenshots -- --url http://localhost:5173 --out screenshots
 */
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const baseUrl = option('--url', process.env.MARIONIA_URL || 'http://localhost:5173');
const outputDir = path.resolve(option('--out', 'screenshots'));
const DESKTOP = { width: 1440, height: 1000 };
// Labels as shown in the sidebar and the "Espace de travail" menu (web/src/components/Sidebar.tsx).
const pageNames = [
  'Conversation', 'Accueil', 'Projets', 'Équipes d’agents', 'Navigateur', 'Mémoire', 'Prompts',
  'Personas', 'Fichiers', 'Outils', 'Tâches', 'Tâches planifiées', 'Activité', 'Consommation', 'Réglages',
];
const slug = (value) => String(value || 'page')
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 70) || 'page';

await fs.mkdir(outputDir, { recursive: true });
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: DESKTOP,
  deviceScaleFactor: 1,
});
page.setDefaultTimeout(5000);

const manifest = {
  generatedAt: new Date().toISOString(),
  url: baseUrl,
  viewport: DESKTOP,
  pages: [],
  errors: [],
};

// Opens a page through the sidebar button, or through the "Espace de travail" menu otherwise.
const goTo = async (label) => {
  const sidebarItem = page.getByRole('button', { name: label, exact: true });
  if (await sidebarItem.count()) {
    await sidebarItem.first().click();
  } else {
    await page.getByRole('button', { name: 'Espace de travail', exact: true }).click();
    await page.getByRole('menuitem', { name: label, exact: true }).click();
  }
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(400);
};

const openPage = async (pageName) => {
  if (pageName === 'Conversation') {
    const conversation = page.locator('.conv-title').first();
    if (await conversation.count()) await conversation.click();
    await page.waitForTimeout(350);
    return;
  }
  await goTo(pageName);
};

try {
  await page.goto(baseUrl, { waitUntil: 'networkidle', timeout: 30000 });
  await page.waitForTimeout(1200);

  for (const pageName of pageNames) {
    try {
      await openPage(pageName);
      const file = slug(pageName) + '-desktop.png';
      await page.screenshot({
        path: path.join(outputDir, file),
        fullPage: true,
        animations: 'disabled',
      });
      manifest.pages.push({ name: pageName, file });
    } catch (error) {
      manifest.errors.push({ scope: 'page', name: pageName, error: String(error) });
    }
  }
} finally {
  await fs.writeFile(
    path.join(outputDir, 'manifest.json'),
    JSON.stringify(manifest, null, 2) + '\n',
    'utf8',
  );
  await browser.close();
}

console.log('Captures terminées : ' + manifest.pages.length + ' pages.');
console.log('Dossier : ' + outputDir);
if (manifest.errors.length) {
  console.warn(manifest.errors.length + ' capture(s) en erreur. Voir manifest.json.');
}
