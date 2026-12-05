#!/usr/bin/env node
/**
 * Capture every MarionIA page and every visible interactive component.
 *
 * Prerequisites:
 *   npm install
 *   npm install -D playwright
 *   npx playwright install chromium
 *   npm run dev
 *
 * Usage:
 *   npm run screenshots
 *   npm run screenshots -- --url http://127.0.0.1:5173 --out screenshots
 *   npm run screenshots -- --components-only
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
const baseUrl = option('--url', process.env.MARIONIA_URL || 'http://127.0.0.1:5173');
const outputDir = path.resolve(option('--out', 'screenshots'));
const componentsOnly = args.includes('--components-only');
const pageNames = [
  'Conversation', 'Mémoire', 'Prompts', 'Personas', 'Fichiers',
  'Outils', 'Tâches', 'Planifiées', 'Consommation', 'Réglages',
];
const slug = (value) => String(value || 'component')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 70) || 'component';

await fs.mkdir(outputDir, { recursive: true });
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 1000 },
  deviceScaleFactor: 1,
});
page.setDefaultTimeout(5000);

const manifest = {
  generatedAt: new Date().toISOString(),
  url: baseUrl,
  pages: [],
  components: [],
  errors: [],
};

try {
  await page.goto(baseUrl, { waitUntil: 'networkidle', timeout: 30000 });
  await page.waitForTimeout(1200);

  if (!componentsOnly) {
    for (const pageName of pageNames) {
      try {
        if (pageName !== 'Conversation') {
          const navItem = page.locator('.page-links button').filter({ hasText: pageName }).first();
          await navItem.click();
          await page.waitForTimeout(500);
        }
        const file = slug(pageName) + '.png';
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
  }

  // Capture visible interactive controls on every application page. This catches
  // controls inside dialogs, menus, forms, and secondary panels as well.
  for (const pageName of pageNames) {
    try {
      if (pageName === 'Conversation') {
        const conversation = page.locator('.conv-title').first();
        if (await conversation.count()) await conversation.click();
        await page.waitForTimeout(350);
      } else {
        const navItem = page.locator('.page-links button').filter({ hasText: pageName }).first();
        await navItem.click();
        await page.waitForTimeout(350);
      }

      const controls = page.locator(
        'button, input, textarea, select, [role="dialog"], [role="menu"], [role="tab"], [role="tabpanel"]'
      );
      const count = await controls.count();
      const seen = new Map();

      for (let index = 0; index < count; index += 1) {
        const control = controls.nth(index);
        try {
          if (!(await control.isVisible())) continue;
          const box = await control.boundingBox();
          if (!box || box.width < 8 || box.height < 8) continue;

          const identity = await control.evaluate((element) => {
            const el = element;
            return {
              tag: el.tagName.toLowerCase(),
              role: el.getAttribute('role') || '',
              label: el.getAttribute('aria-label') ||
                el.getAttribute('title') ||
                el.getAttribute('placeholder') ||
                (el.innerText || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 80),
              testId: el.getAttribute('data-testid') || '',
            };
          });
          const key = identity.tag + '-' + identity.role + '-' + identity.testId + '-' + identity.label;
          const occurrence = (seen.get(key) || 0) + 1;
          seen.set(key, occurrence);
          const file = slug(pageName) + '--' + slug(identity.testId || identity.label || identity.tag) + '-' + occurrence + '.png';

          await control.screenshot({
            path: path.join(outputDir, file),
            animations: 'disabled',
            timeout: 5000,
          });
          manifest.components.push({
            page: pageName,
            file,
            ...identity,
            occurrence,
          });
        } catch (error) {
          manifest.errors.push({ scope: 'component', page: pageName, index, error: String(error) });
        }
      }
    } catch (error) {
      manifest.errors.push({ scope: 'component-page', name: pageName, error: String(error) });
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

console.log('Captures terminées : ' + manifest.pages.length + ' pages, ' + manifest.components.length + ' composants.');
console.log('Dossier : ' + outputDir);
if (manifest.errors.length) {
  console.warn(manifest.errors.length + ' capture(s) en erreur. Voir manifest.json.');
}
