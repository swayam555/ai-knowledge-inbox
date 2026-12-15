import { expect, test, type Page } from '@playwright/test';

const SITE = 'http://127.0.0.1:4799/site';

/** Unique marker so tests never collide with each other's (de-duplicated) content. */
const uid = () => Math.random().toString(36).slice(2, 8);

async function addNote(page: Page, content: string, opts: { title?: string; tags?: string } = {}) {
  await page.getByRole('tab', { name: /Note/ }).click();
  await page.getByLabel('Note content').fill(content);
  if (opts.title) await page.getByLabel('Title').fill(opts.title);
  if (opts.tags) await page.getByLabel('Tags').fill(opts.tags);
  await page.getByRole('button', { name: 'Save note' }).click();
}

async function addLink(page: Page, url: string) {
  await page.getByRole('tab', { name: /Link/ }).click();
  await page.getByLabel('URL').fill(url);
  await page.getByRole('button', { name: 'Save link' }).click();
}

const row = (page: Page, title: string | RegExp) => page.getByTestId('item-row').filter({ hasText: title });

async function ask(page: Page, question: string) {
  await page.locator('#question').fill(question);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('answer-meta')).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('server-status')).toContainText('chunks');
});

test('save a note, ask about it, and follow the citation', async ({ page }, info) => {
  const id = uid();
  await addNote(page, `Project ${id}: the launch is on April 9 in Bengaluru. Meera owns the press release and the budget is 4 lakh.`, {
    title: `Launch ${id}`,
    tags: 'work, launch',
  });
  const item = row(page, `Launch ${id}`);
  await expect(item).toHaveAttribute('data-status', 'ready');
  await expect(item).toContainText('#launch');

  await ask(page, `When and where is the project ${id} launch?`);
  const answer = page.getByTestId('answer');
  if (info.project.name === 'llm') {
    await expect(page.getByTestId('answer-meta')).toContainText('Generated answer · mock-gpt');
    await expect(answer).toContainText('Based on your saved content');
  } else {
    await expect(page.getByTestId('answer-meta')).toContainText('Quoted from your sources');
    await expect(answer).toContainText('April 9 in Bengaluru');
  }

  const first = page.getByTestId('source').first();
  await expect(first).toContainText(`Launch ${id}`);
  await expect(first).toHaveAttribute('data-cited', 'true');

  await answer.getByRole('button', { name: 'Show source 1' }).first().click();
  await expect(first).toHaveClass(/border-ochre/);

  // The question is kept in history and can be reopened without asking again.
  const history = page.getByRole('region', { name: 'Recent questions' });
  await expect(history).toContainText(`project ${id} launch`);
  await page.reload();
  await page.getByRole('region', { name: 'Recent questions' }).getByText(`project ${id} launch`).click();
  await expect(page.getByTestId('source').first()).toContainText(`Launch ${id}`);
});

test('ingest a URL server-side and scope a question to it', async ({ page }) => {
  await page.goto('/');
  const already = await row(page, 'Espresso guide').count();
  if (!already) await addLink(page, `${SITE}/espresso`);
  const item = row(page, 'Espresso guide');
  await expect(item).toHaveAttribute('data-status', 'ready');
  await expect(item).toContainText('127.0.0.1');

  // Nav/footer boilerplate was stripped by the extractor.
  await item.getByRole('button', { name: /^Espresso guide/ }).click();
  const drawer = page.getByRole('dialog', { name: 'Item details' });
  await expect(drawer).toContainText('18 grams of finely ground coffee');
  await expect(drawer).not.toContainText('Sign in');
  await drawer.getByRole('button', { name: /Chunks/ }).click();
  await expect(drawer.getByText(/^#1 · chars/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();

  await item.getByRole('button', { name: 'Ask about Espresso guide' }).click();
  await expect(page.getByRole('form', { name: 'Ask a question' })).toContainText('Only:');
  await ask(page, 'What water temperature should I use?');
  const sources = page.getByTestId('source');
  await expect(sources.first()).toContainText('Espresso guide');
  for (const s of await sources.all()) await expect(s).toContainText('Espresso guide');
  await expect(page.getByTestId('answer')).toContainText(/9[0-6]|degrees|temperature|espresso/i);
});

test('says so when nothing relevant is saved', async ({ page }) => {
  await ask(page, 'What is the boiling point of liquid nitrogen on Neptune?');
  await expect(page.getByTestId('answer-meta')).toContainText('No matching content');
  await expect(page.getByTestId('answer')).toContainText("couldn't find anything");
  await expect(page.getByTestId('source')).toHaveCount(0);
});

test('rejects duplicates and points at the existing item', async ({ page }) => {
  const text = `Duplicate check ${uid()}: the wifi password at the cabin is on the fridge.`;
  await addNote(page, text);
  await expect(row(page, 'Duplicate check')).toHaveCount(1);
  await addNote(page, text);
  await expect(page.getByText('Already in your inbox.')).toBeVisible();
  await expect(row(page, 'Duplicate check')).toHaveCount(1);
});

test('shows failed URLs with the reason, and deletes items in two clicks', async ({ page }) => {
  const url = `${SITE}/missing-${uid()}`;
  await addLink(page, url);
  const item = row(page, url);
  await expect(item).toHaveAttribute('data-status', 'failed');
  await expect(item).toContainText('HTTP 404');
  await expect(item.getByRole('button', { name: /^Retry/ })).toBeVisible();

  await item.getByRole('button', { name: /^Delete/ }).click();
  await item.getByRole('button', { name: /^Confirm delete/ }).click();
  await expect(item).toHaveCount(0);
});

test('imports a text file as a note and filters the library', async ({ page }) => {
  const id = uid();
  await page.getByTestId('file-input').setInputFiles({
    name: `recipe-${id}.md`,
    mimeType: 'text/markdown',
    buffer: Buffer.from(`# Dal tadka ${id}\n\nSoak toor dal for 30 minutes, pressure cook for 3 whistles, then temper with ghee, cumin and garlic.`),
  });
  await expect(page.getByLabel('Title')).toHaveValue(`recipe-${id}`);
  await page.getByRole('button', { name: 'Save note' }).click();
  await expect(row(page, `recipe-${id}`)).toHaveAttribute('data-status', 'ready');

  await page.getByLabel('Filter library').fill(id);
  await expect(page.getByTestId('item-row')).toHaveCount(1);
  await page.getByRole('button', { name: 'Links' }).click();
  await expect(page.getByText('Nothing matches these filters.')).toBeVisible();
});

test('keyboard: "/" focuses the question box', async ({ page }) => {
  await page.locator('body').click();
  await page.keyboard.press('/');
  await expect(page.locator('#question')).toBeFocused();
});

test('Stop cancels a streaming answer without re-asking', async ({ page }, info) => {
  test.skip(info.project.name !== 'llm', 'streaming is only slow enough to stop with the LLM mock');
  const id = uid();
  await addNote(page, `Stop test ${id}: the quarterly review happens on the third Friday of each quarter.`);
  await expect(row(page, `Stop test ${id}`)).toHaveAttribute('data-status', 'ready');

  const queries: string[] = [];
  page.on('request', (r) => r.method() === 'POST' && r.url().endsWith('/query') && queries.push(r.url()));
  await page.locator('#question').fill(`Tell me slowly when the stop test ${id} review happens`);
  await page.keyboard.press('Enter');
  const stop = page.getByRole('button', { name: 'Stop', exact: true });
  await expect(stop).toBeVisible();
  await expect(page.getByTestId('answer')).toContainText('Based on your saved content');
  await stop.click();

  await expect(page.getByRole('button', { name: 'Ask', exact: true })).toBeVisible();
  await page.waitForTimeout(1500);
  expect(queries).toHaveLength(1); // the bug re-submitted the form, sending a second /query
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
});
