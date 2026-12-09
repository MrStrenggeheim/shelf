import { test, expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import type { Editor } from '@tiptap/core';

const note = (path: string, title = 'Working with ideas') => ({
  path,
  content: `---\ntitle: ${title}\n---\n\n# ${title}\n\nA working note.`,
  body: `# ${title}`,
  html: `<h1 id="note-title">${title}</h1><p>Knowledge grows one connection at a time.</p><h2 id="capture">Capture what matters</h2><p>Keep a <a href="/notes/research/related">related thought</a> close.</p><h2 id="connect">Make connections</h2><blockquote><p>A note is a starting point for a conversation.</p></blockquote><pre><code class="language-mermaid">graph LR\n A[Ideas] --> B[Notes]</code></pre>`,
  metadata: {
    title,
    type: 'note',
    tags: ['thinking', 'research'],
    sources: ['https://example.com/source'],
  },
  checksum: 'original',
  diagnostics: [],
  toc: [
    { id: 'capture', title: 'Capture what matters', level: 2 },
    { id: 'connect', title: 'Make connections', level: 2 },
  ],
  backlinks: [{ path: 'research/related.md', title: 'Related thought' }],
  modified: '2026-10-30T12:00:00Z',
});
async function mock(page: Page, basePath = '') {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const endpoint = url.pathname.slice(basePath.length + 5);
    const method = route.request().method();
    const fulfill = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body).replaceAll('href=\\"/notes/', `href=\\"${basePath}/notes/`) });
    if (endpoint === 'config')
      return fulfill({
        title: 'Fieldnotes',
        limits: { page_lines: 300, folder_pages: 50 },
        basic_memory: { available: true, message: 'Ready' },
      });
    if (endpoint === 'tree')
      return fulfill({
        revision: '1',
        nodes: [
          { path: 'index.md', title: 'Library', directory: false },
          {
            path: 'research',
            title: 'Research',
            directory: true,
            children: [
              { path: 'research/index.md', title: 'Research overview', directory: false },
              { path: 'research/log.md', title: 'Research log', directory: false },
              { path: 'research/ideas.md', title: 'Working with ideas', directory: false },
              { path: 'research/related.md', title: 'Related thought', directory: false },
            ],
          },
        ],
      });
    if (endpoint === 'note' && method === 'GET') {
      const path = url.searchParams.get('path')!;
      if (!['index.md', 'research/index.md', 'research/log.md', 'research/ideas.md', 'research/related.md'].includes(path))
        return fulfill({ detail: { message: 'This note does not exist yet.' } }, 404);
      return fulfill(
        note(
          path,
          path === 'index.md'
            ? 'Library'
            : path === 'research/index.md' ? 'Research overview'
            : path === 'research/log.md' ? 'Research log'
            : path.includes('related')
              ? 'Related thought'
              : undefined,
        ),
      );
    }
    if (endpoint === 'note') {
      const body = route.request().postDataJSON();
      return fulfill({ ...note(body.path), content: body.content, checksum: 'saved' });
    }
    if (endpoint === 'preview') {
      const body = route.request().postDataJSON();
      return fulfill({
        html: `<p>${body.content.includes('Unpublished') ? 'Unpublished draft' : 'Draft preview'}</p>`,
        toc: [],
      });
    }
    if (endpoint === 'validate') {
      const body = route.request().postDataJSON();
      return fulfill({
        content: body.content + '\n',
        diagnostics: [
          { rule: 'safe-fix', severity: 'info', message: 'Final newline added.', path: body.path },
        ],
        errors: 0,
        warnings: 0,
        changed: true,
      });
    }
    if (endpoint === 'search')
      return fulfill({
        available: true,
        mode: 'hybrid',
        results: [
          {
            path: 'research/related.md',
            title: 'Related thought',
            snippet: 'A useful connection.',
            score: 0.9,
          },
        ],
      });
    if (endpoint === 'graph')
      return fulfill({
        nodes: [
          { id: 'research/ideas.md', title: 'Working with ideas' },
          { id: 'research/related.md', title: 'Related thought' },
        ],
        edges: [{ source: 'research/ideas.md', target: 'research/related.md' }],
      });
    if (endpoint === 'changes') return fulfill({ revision: '1', changed: false });
    return fulfill({ detail: 'Unmocked endpoint' }, 500);
  });
  return errors;
}

test('path-prefixed app keeps navigation and API calls inside its mount', async ({ page }) => {
  const errors = await mock(page, '/knowledge');
  await page.route('**/knowledge/notes/**', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replace('<meta name="kb-base-path" content="" />', '<meta name="kb-base-path" content="/knowledge" />') });
  });
  await page.goto('/knowledge/notes/research/ideas');
  await expect(page.locator('.page-header h1')).toHaveText('Working with ideas');
  await expect(page.locator('#brand-title')).toHaveAttribute('href', '/knowledge/');
  await page.locator('#article').getByRole('link', { name: 'related thought', exact: true }).click();
  await expect(page).toHaveURL('/knowledge/notes/research/related');
  await expect(page.locator('.page-header h1')).toHaveText('Related thought');
  await expect(page.locator('.diagram svg')).toBeVisible();
  expect(errors).toEqual([]);
});
async function viewMode(scope: Page | Locator, mode: 'Preview' | 'Edit' | 'Source') {
  await scope.getByLabel('View mode', { exact: true }).click();
  await scope.getByRole('menuitemradio', { name: mode, exact: true }).click();
}

async function openRelatedTab(page: Page) {
  await page.getByRole('navigation', { name: 'Page tree' }).getByRole('link', { name: 'Related thought' }).click({ button: 'middle' });
  await page.getByRole('navigation', { name: 'Open notes' }).getByRole('link', { name: 'Related thought' }).click();
}

async function edit(page: Page, content = 'Unpublished changes') {
  await viewMode(page, 'Source');
  const editor = page.getByRole('textbox', { name: 'Markdown source' });
  await expect(editor).toBeVisible();
  await replaceSource(page, content);
  return editor;
}

async function replaceSource(page: Page, content: string, scope: Page | Locator = page) {
  const editor = scope.getByRole('textbox', { name: 'Markdown source' });
  await editor.click();
  await editor.press('ControlOrMeta+a');
  await page.keyboard.insertText(content);
  // Wait for CodeMirror's document update, not just contenteditable DOM changes.
  await expect.poll(() => page.evaluate(() => {
    const drafts = JSON.parse(localStorage.getItem('kb:drafts') || '{}');
    return Object.values(drafts).map((draft: any) => draft.content);
  })).toContain(content);
}

test('reading, favorites, outline, metadata, lazy Mermaid and graph navigation', async ({
  page,
}) => {
  const errors = await mock(page);
  await page.goto('/notes/research/ideas');
  await expect(
    page.getByRole('heading', { name: 'Working with ideas', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Add to favorites' }).click();
  await expect(
    page
      .getByRole('navigation', { name: 'Favorites' })
      .getByRole('link', { name: 'Working with ideas' }),
  ).toBeVisible();
  await page
    .getByRole('navigation', { name: 'On this page' })
    .getByRole('link', { name: 'Capture what matters' })
    .click();
  await expect(page.locator('#capture')).toBeFocused();
  await page.locator('.metadata-panel summary').click();
  await expect(page.locator('dd').filter({ hasText: 'thinking' })).toBeVisible();
  await page.locator('.sources-panel summary').click();
  await expect(page.locator('.sources-panel a')).toHaveAttribute(
    'href',
    'https://example.com/source',
  );
  await expect(page.locator('.page-header h1')).toHaveAttribute('id', 'note-title');
  await expect(page.locator('.diagram svg')).toBeVisible();
  await expect(page.locator('.diagram svg')).toContainText('Ideas');
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.getByRole('button', { name: 'Connections', exact: true }).click();
  await page.getByRole('link', { name: 'Open Related thought', exact: true }).click();
  await expect(page).toHaveURL('/notes/research/related');
  expect(errors).toEqual([]);
});

test('draft survives navigation and reload, preview uses server, validation applies fixes and save uses checksum', async ({
  page,
}) => {
  await mock(page);
  await page.goto('/notes/research/ideas');
  await edit(page);
  await viewMode(page, 'Preview');
  await expect(page.locator('#article')).toHaveText('Unpublished draft');
  await viewMode(page, 'Preview');
  await expect(page.locator('#article')).toHaveText('Unpublished draft');
  await page
    .getByRole('navigation', { name: 'Page tree' })
    .getByRole('link', { name: 'Related thought' })
    .click();
  await expect(page).toHaveURL('/notes/research/related');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Markdown source' })).toHaveText(
    'Unpublished changes',
  );
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Markdown source' })).toHaveText(
    'Unpublished changes',
  );
  await page.getByRole('button', { name: 'Validate', exact: true }).click();
  await expect(page.getByText('Final newline added.')).toBeAttached();
  await page.getByRole('textbox', { name: 'Change summary', exact: true }).fill('Clarify evidence');
  const saved = page.waitForRequest(
    (request) => request.url().endsWith('/api/note') && request.method() === 'POST',
  );
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const request = await saved;
  expect(request.postDataJSON()).toMatchObject({
    path: 'research/ideas.md',
    checksum: 'original',
    content: 'Unpublished changes\n',
    summary: 'Clarify evidence',
  });
  await expect(page.locator('.view-mode-menu summary')).toHaveText('Preview');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('kb:drafts')!))).toEqual({});
});

test('new note path and null checksum; generated notes remain read-only', async ({ page }) => {
  await mock(page);
  await page.goto('/');
  await expect(page.getByText('Generated page · read only')).toBeVisible();
  await viewMode(page, 'Source');
  await expect(page.getByRole('textbox', { name: 'Markdown source' })).toHaveAttribute('contenteditable', 'false');
  await viewMode(page, 'Preview');
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
  await page.locator('#explorer-menu').click();
  await page.getByRole('button', { name: 'New note', exact: true }).click();
  await page.getByLabel('Note path', { exact: true }).fill('../outside.md');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.getByText('Use a relative path', { exact: false })).toBeVisible();
  await page.getByLabel('Note path', { exact: true }).fill('research/new idea.md');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.getByRole('textbox', { name: 'Markdown source' })).toBeVisible();
  const saved = page.waitForRequest(
    (request) => request.url().endsWith('/api/note') && request.method() === 'POST',
  );
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  expect((await saved).postDataJSON()).toMatchObject({
    path: 'research/new idea.md',
    checksum: null,
  });
});

for (const status of [422, 409])
  test(`save ${status} preserves draft content and original checksum`, async ({ page }) => {
    await mock(page);
    await page.route('**/api/note', (route) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify({
          detail: {
            message:
              status === 409 ? 'Another writer changed this note.' : 'Correct the note title.',
            diagnostics: [
              {
                severity: 'error',
                rule: 'title',
                message: 'A title is required.',
                path: 'research/ideas.md',
              },
            ],
            content: 'Server suggestion',
          },
        }),
      }),
    );
    await page.goto('/notes/research/ideas');
    await edit(page);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('draft is preserved');
    await expect(page.getByRole('textbox', { name: 'Markdown source' })).toHaveText(
      'Unpublished changes',
    );
    expect(
      await page.evaluate(
        () => JSON.parse(localStorage.getItem('kb:drafts')!)['research/ideas.md'],
      ),
    ).toMatchObject({ content: 'Unpublished changes', checksum: 'original' });
  });

test('search uses Basic Memory and keyboard navigation', async ({ page }) => {
  await mock(page);
  await page.goto('/notes/research/ideas');
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('searchbox')).toBeFocused();
  await page.getByRole('searchbox').fill('connected ideas');
  await expect(page.locator('.search-label')).toContainText('Basic Memory · Hybrid search');
  await page.getByRole('searchbox').press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/notes/research/related');
});

test('visible polling preserves a dirty editor and shows a refresh notice', async ({ page }) => {
  await mock(page);
  await page.clock.install();
  await page.goto('/notes/research/ideas');
  await edit(page);
  await page.route('**/api/changes?*', (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ changed: true, revision: '2' }),
    }),
  );
  await page.clock.fastForward(11000);
  await expect(page.locator('#notice')).toContainText('Your draft is preserved');
  await expect(page.getByRole('textbox', { name: 'Markdown source' })).toHaveText(
    'Unpublished changes',
  );
});

test('background navigation failures stay visible without disturbing a draft', async ({ page }) => {
  await mock(page);
  await page.clock.install();
  await page.goto('/notes/research/ideas');
  await edit(page);
  const trigger = page.locator('#window-actions .service-status button');
  const panel = page.locator('.service-status .status-card');
  await expect(trigger).toBeHidden();
  await expect(page.locator('.sidebar-footer')).toHaveCount(0);
  let available = true;
  let offline = false;
  let navigation = { pending: false, error: 'private technical detail' as string | null, issue: 'search_index', run: 7 };
  await page.route('**/api/changes?*', route => offline ? route.abort() : route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ changed: false, revision: '1', navigation, basic_memory: { available } }),
  }));
  await page.clock.fastForward(11000);
  await expect(trigger).toHaveAccessibleName('Search couldn’t update');
  const adjacent = page.getByRole('button', { name: 'Limit content width' });
  for (const property of ['width', 'height', 'padding', 'border-radius', 'background-color']) {
    await expect(trigger).toHaveCSS(property, await adjacent.evaluate((el, prop) => getComputedStyle(el).getPropertyValue(prop), property));
  }
  await trigger.focus(); await page.keyboard.press('Enter');
  await expect(panel).toBeVisible();
  await expect(panel).toContainText('Open the page in Explorer');
  await expect(panel).not.toContainText('Refresh #7');
  await expect(panel).not.toContainText('private technical detail');
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(trigger).toBeFocused();
  available = false;
  navigation.issue = 'navigation';
  await page.clock.fastForward(11000);
  await trigger.click();
  await expect(panel).toContainText('Search and saving are unavailable');
  await expect(panel).toContainText('Page lists may be out of date');
  await page.getByRole('heading', { name: 'Working with ideas', exact: true }).click();
  await expect(panel).toBeHidden();
  offline = true;
  await page.clock.fastForward(11000);
  await expect(trigger).toHaveAccessibleName('Shelf is unreachable');
  await trigger.click();
  await expect(panel).toContainText('Check your connection');
  offline = false; available = true;
  navigation = { ...navigation, pending: true, error: null };
  await page.clock.fastForward(11000);
  await expect(trigger).toBeHidden();
  await expect(panel).toBeHidden();
  await expect(page.getByRole('textbox', { name: 'Markdown source' })).toHaveText('Unpublished changes');
});

test('phone More keeps search wide and restores secondary controls on resize', async ({ page }) => {
  await mock(page);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/notes/research/ideas');
  const more = page.getByLabel('More actions', { exact: true });
  await expect(more).toBeVisible();
  await expect(page.locator('#theme')).toBeHidden();
  expect((await page.locator('#open-search').boundingBox())!.width).toBeGreaterThan(150);
  await more.click();
  for (const id of ['history-back', 'history-forward', 'theme', 'toggle-reading-width'])
    await expect(page.locator(`.phone-actions #${id}`)).toBeVisible();
  await page.locator('#theme').focus();
  await page.keyboard.press('Escape');
  await expect(more).toBeFocused();
  await more.click();
  await page.locator('#toggle-reading-width').click();
  await expect(page.locator('#toggle-reading-width')).toBeHidden();
  await page.setViewportSize({ width: 1000, height: 700 });
  await expect(more).toBeHidden();
  await expect(page.locator('.window-center #theme')).toBeVisible();
  await expect(page.locator('#window-actions > #toggle-reading-width')).toHaveAttribute('aria-pressed', 'true');
});

test('mobile navigation, theme persistence, and no horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = await mock(page);
  await page.goto('/notes/research/ideas');
  await expect(
    page.getByRole('heading', { name: 'Working with ideas', exact: true }),
  ).toBeVisible();
  await page.locator('.mobile-outline summary').click();
  await page
    .getByRole('navigation', { name: 'Mobile page outline' })
    .getByRole('link', { name: 'Capture what matters' })
    .click();
  await expect(page.locator('#capture')).toBeFocused();
  await page.getByRole('button', { name: 'Toggle left sidebar' }).click();
  await expect(page.getByRole('navigation', { name: 'Page tree' })).toBeInViewport();
  await page.getByLabel('More actions', { exact: true }).click();
  await page.getByRole('button', { name: /Use .* theme/ }).click();
  const theme = await page.locator('html').getAttribute('data-theme');
  await page.getByRole('button', { name: 'Close navigation' }).click();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme!);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  expect(errors).toEqual([]);
});

test('unsafe HTML and malformed URL paths are handled safely', async ({ page }) => {
  await mock(page);
  await page.route('**/api/note?*', (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        ...note('research/ideas.md'),
        html: '<p>Safe content</p><img src="x" onerror="window.injected=true"><script>window.injected=true</script>',
      }),
    }),
  );
  await page.goto('/notes/research/ideas');
  await expect(page.locator('#article')).toContainText('Safe content');
  expect(
    await page.evaluate(() => (window as Window & { injected?: boolean }).injected),
  ).toBeUndefined();
  await page.goto('/notes/research%2F..%2Fsecret');
  await expect(page.locator('#page')).toContainText('invalid note path');
});

test('edits made while saving survive the response, even when reverted to original', async ({
  page,
}) => {
  await mock(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/note', async (route) => {
    const body = route.request().postDataJSON();
    await gate;
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ ...note(body.path), content: body.content, checksum: 'saved' }),
    });
  });
  await page.goto('/notes/research/ideas');
  const editor = await edit(page, 'Submitted content');
  const request = page.waitForRequest(
    (request) => request.url().endsWith('/api/note') && request.method() === 'POST',
  );
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await request;
  await replaceSource(page, note('research/ideas.md').content);
  release();
  await expect(page.getByRole('textbox', { name: 'Markdown source' })).toContainText(
    'A working note.',
  );
  await expect
    .poll(() =>
      page.evaluate(() => JSON.parse(localStorage.getItem('kb:drafts')!)['research/ideas.md']),
    )
    .toMatchObject({ checksum: 'saved', content: note('research/ideas.md').content });
});

test('external changes invalidate cached notes on next navigation', async ({ page }) => {
  await mock(page);
  await page.clock.install();
  await page.goto('/notes/research/ideas');
  await page
    .getByRole('navigation', { name: 'Page tree' })
    .getByRole('link', { name: 'Related thought' })
    .click();
  await page.route('**/api/changes?*', (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ changed: true, revision: '2' }),
    }),
  );
  await page.route('**/api/note?path=research%2Fideas.md', (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        ...note('research/ideas.md'),
        html: '<p>Fresh server content</p>',
        checksum: 'new',
      }),
    }),
  );
  await page.clock.fastForward(11000);
  await expect(page.locator('#notice')).toBeVisible();
  await expect(page).toHaveURL('/notes/research/related');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.locator('#article')).toHaveText('Fresh server content');
});

test('compact full-width chrome centers search above all three panes', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await mock(page);
  await page.goto('/notes/research/ideas');
  await expect(page.locator('.page-header h1')).toBeVisible();
  const bar = (await page.locator('.topbar').boundingBox())!;
  const search = (await page.locator('.search-box').boundingBox())!;
  const tabs = (await page.locator('#tabs').boundingBox())!;
  const sidebar = (await page.locator('#sidebar').boundingBox())!;
  expect(bar.x).toBe(0);
  expect(bar.width).toBe(1600);
  expect(bar.height).toBeLessThanOrEqual(40);
  expect(Math.abs(search.x + search.width / 2 - 800)).toBeLessThan(3);
  expect(search.width).toBeGreaterThanOrEqual(500);
  expect(tabs.height).toBeLessThanOrEqual(32);
  expect(sidebar.y).toBe(bar.height);
  await expect(page.locator('#page-rail .backlinks')).toBeVisible();
  expect(await page.locator('#article').evaluate(e => getComputedStyle(e).fontFamily)).not.toContain('Georgia');
});

test('plain note navigation and Back and Forward reuse the same Shelf tab', async ({ page }) => {
  await mock(page);
  await page.goto('/notes/research/ideas');
  const tabs = page.locator('#tabs .tab-link');
  await expect(tabs).toHaveText(['Working with ideas']);
  const id = (await tabs.getAttribute('data-tab-id'))!;
  async function expectTab(title: string) {
    await expect(tabs).toHaveText([title]);
    await expect(tabs).toHaveAttribute('data-tab-id', id);
    await expect(page.locator('.page-header h1')).toHaveText(title);
  }
  await expect(page.getByRole('button', { name: 'Back', exact: true })).toBeDisabled();
  await page.getByRole('navigation', { name: 'Page tree' }).getByRole('link', { name: 'Related thought' }).click();
  await expect(page).toHaveURL('/notes/research/related');
  await expectTab('Related thought');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL('/notes/research/ideas');
  await expectTab('Working with ideas');
  await page.getByRole('button', { name: 'Forward', exact: true }).click();
  await expect(page).toHaveURL('/notes/research/related');
  await expectTab('Related thought');
});

test('middle-clicking an article link opens a background Shelf tab', async ({ page, context }) => {
  await mock(page);
  await page.goto('/notes/research/ideas');
  await page.locator('#article').getByRole('link', { name: 'related thought' }).click({ button: 'middle' });
  await expect(page.locator('#tabs .tab-link')).toHaveText(['Working with ideas', 'Related thought']);
  await expect(page.locator('#tabs [aria-current="page"]')).toHaveText('Working with ideas');
  await expect(page.locator('.page-header h1')).toHaveText('Working with ideas');
  await expect(page.getByRole('button', { name: 'Back', exact: true })).toBeDisabled();
  await expect(page).toHaveURL('/notes/research/ideas');
  expect(context.pages()).toHaveLength(1);
});

test('a note link context menu copies the destination and opens a Shelf tab', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await mock(page);
  await page.goto('/notes/research/ideas');
  const target = page.getByRole('navigation', { name: 'Page tree' }).getByRole('link', { name: 'Related thought' });
  await target.click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Link actions' });
  await menu.getByRole('menuitem', { name: 'Copy link', exact: true }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(new URL('/notes/research/related', page.url()).href);
  await expect(page.locator('#tabs .tab-link')).toHaveText(['Working with ideas']);
  await target.click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Open in new tab', exact: true }).click();
  await expect(page.locator('#tabs .tab-link')).toHaveText(['Working with ideas', 'Related thought']);
  await expect(page.locator('#tabs [aria-current="page"]')).toHaveText('Working with ideas');
  await expect(page).toHaveURL('/notes/research/ideas');
  expect(context.pages()).toHaveLength(1);
});

test('pane toggles persist and ignore the retired swap preference', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.addInitScript(() => localStorage.setItem('kb:sidebars-swapped', 'true'));
  await mock(page);
  await page.goto('/notes/research/ideas');
  await expect(page.locator('.page-header h1')).toBeVisible();
  await page.getByRole('button', { name: 'Toggle right sidebar' }).click();
  await expect(page.locator('#page-rail')).toBeHidden();
  await page.reload();
  await expect(page.locator('#page-rail')).toBeHidden();
  await page.getByRole('button', { name: 'Toggle right sidebar' }).click();
  expect((await page.locator('#sidebar').boundingBox())!.x).toBeLessThan((await page.locator('#page-rail').boundingBox())!.x);
  await expect(page.getByRole('button', { name: 'Swap sidebars' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Toggle focus mode' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Toggle left sidebar' }).click();
  await expect(page.locator('#sidebar')).toBeHidden();
  await page.getByRole('button', { name: 'Toggle left sidebar' }).click();
  await expect(page.locator('#sidebar')).toBeVisible();
  await expect(page.locator('#page-rail')).toBeVisible();
});

test('page copy controls preserve source and canonical reader URL', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await mock(page);
  await page.goto('/notes/research/ideas');
  await page.getByRole('button', { name: 'Copy link', exact: true }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('/notes/research/ideas');
  await page.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(note('research/ideas.md').content);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(note('research/ideas.md').content);
});

test('explorer filter narrows files without invoking semantic search', async ({ page }) => {
  await mock(page);
  await page.goto('/notes/research/ideas');
  await page.getByRole('button', { name: 'Filter explorer' }).click();
  await page.getByRole('searchbox', { name: 'Filter files' }).fill('related');
  await expect(page.getByRole('navigation', { name: 'Page tree' }).getByRole('link', { name: 'Related thought' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Page tree' }).getByRole('link', { name: 'Working with ideas' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Filter explorer' }).click();
  await expect(page.getByRole('navigation', { name: 'Page tree' }).getByRole('link', { name: 'Working with ideas' })).toBeVisible();
});

test('recorded verification appears beside lifecycle rather than being inferred', async ({ page }) => {
  await mock(page);
  await page.route('**/api/note?*', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({
    ...note('research/ideas.md'), metadata: { ...note('research/ideas.md').metadata, status: 'stable', verified: { by: 'process:test', at: '2026-10-30T12:00:00Z' } },
  }) }));
  await page.goto('/notes/research/ideas');
  await expect(page.locator('.page-facts')).toContainText('stable');
  await expect(page.locator('.page-facts')).toContainText('Machine-confirmed');
  await expect(page.locator('.page-facts')).not.toContainText('Human-reviewed');
});

test('Chrome install offer adds one working action without a persistent banner', async ({ page }) => {
  await mock(page);
  await page.goto('/notes/research/ideas');
  await expect(page.locator('.page-header h1')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Install Shelf' })).toHaveCount(0);
  await page.evaluate(() => {
    const offered = new Event('beforeinstallprompt', { cancelable: true });
    Object.assign(offered, { prompt: async () => { document.body.dataset.prompted = 'true'; }, userChoice: Promise.resolve({ outcome: 'accepted', platform: 'web' }) });
    window.dispatchEvent(offered);
  });
  await page.getByRole('button', { name: 'Install Shelf' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-prompted', 'true');
  await expect(page.getByRole('button', { name: 'Install Shelf' })).toHaveCount(0);
});

test('folder names open their overview while generated entries stay out of the tree', async ({ page }) => {
  await mock(page);
  await page.goto('/notes/research/ideas');
  const tree = page.getByRole('navigation', { name: 'Page tree' });
  await expect(tree.getByRole('link', { name: 'Research overview', exact: true })).toHaveCount(0);
  await expect(tree.getByRole('link', { name: 'Research log', exact: true })).toHaveCount(0);
  await tree.getByRole('link', { name: 'Research', exact: true }).click();
  await expect(page).toHaveURL('/notes/research/index');
  await expect(page.locator('.page-header h1')).toHaveText('Research overview');
  await page.locator('#explorer-menu').click();
  await page.getByRole('button', { name: 'Show generated pages', exact: true }).click();
  await expect(tree.getByRole('link', { name: 'Research overview', exact: true })).toBeVisible();
  await expect(tree.getByRole('link', { name: 'Research log', exact: true })).toBeVisible();
});

test('math renders in reading and preview with local fonts and accessible MathML', async ({ page }) => {
  const errors = await mock(page);
  const html = '<h1>Working with ideas</h1><p>A formula <span class="math inline">x_i^2 + \\frac{1}{2}</span>.</p><div class="math display">\\begin{aligned} y &amp;= \\sum_i x_i \\\\ z &amp;= \\sqrt{y} \\end{aligned}</div><pre><code>$leave_code$</code></pre>';
  await page.route('**/api/note?*', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...note('research/ideas.md'), html }) }));
  await page.route('**/api/preview', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ html, toc: [] }) }));
  await page.goto('/notes/research/ideas');
  await expect(page.locator('#article .katex')).toHaveCount(2);
  await expect(page.locator('#article math')).toHaveCount(2);
  await expect(page.locator('#article .katex-display')).toHaveCount(1);
  await expect(page.locator('#article code')).toHaveText('$leave_code$');
  await expect(page.locator('.math-error')).toHaveCount(0);
  await expect.poll(() => page.evaluate(async () => {
    await document.fonts.ready;
    return document.fonts.check('16px KaTeX_Main');
  })).toBe(true);
  await edit(page, 'Updated equation');
  await viewMode(page, 'Preview');
  await expect(page.locator('#article .katex')).toHaveCount(2);
  await expect(page.locator('.math-error')).toHaveCount(0);
  expect(errors).toEqual([]);
});

for (const theme of ['light', 'dark']) {
  test(`proof boxes start collapsed and expand as block text in ${theme}`, async ({ page }) => {
    const errors = await mock(page);
    await page.addInitScript(value => localStorage.setItem('kb:theme', JSON.stringify(value)), theme);
    const html = '<h1>Working with ideas</h1><section class="callout callout-theorem"><div class="callout-header"><span class="callout-title">Taylor expansion</span><span class="callout-label">Theorem</span></div><div class="callout-body"><p>The error becomes negligible relative to the step.</p></div></section><details class="callout callout-proof"><summary class="callout-header"><span class="callout-title">First-order Taylor expansion</span><span class="callout-label">Proof</span></summary><div class="callout-body"><p>Start from the derivative definition.</p><div class="math display">\\frac{r(h)}{h}\\longrightarrow0</div><p>Taking absolute values gives the result.</p></div></details>';
    await page.route('**/api/note?*', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...note('research/ideas.md'), html }) }));
    await page.route('**/api/preview', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ html, toc: [] }) }));
    await page.goto('/notes/research/ideas');
    const verify = async (selector: string) => {
      const proof = page.locator(selector).locator('.callout-proof');
      const header = proof.locator('summary');
      const body = proof.locator('.callout-body');
      await expect(header).toBeVisible();
      await expect(proof).not.toHaveAttribute('open');
      await expect(body).toBeHidden();
      expect((await proof.boundingBox())!.height).toBeLessThan(48);
      await header.click();
      await expect(body).toBeVisible();
      await expect(body.locator('p')).toHaveCount(2);
      await expect(body.locator('.katex')).toHaveCount(1);
      await expect(body.locator('.math-error')).toHaveCount(0);
      const surroundingFont = await page.locator(selector).locator('.callout-theorem p').evaluate(node => getComputedStyle(node).fontSize);
      await expect(body.locator('p').first()).toHaveCSS('font-size', surroundingFont);
      const layout = await proof.evaluate(node => {
        const header = node.querySelector('summary')!.getBoundingClientRect();
        const title = node.querySelector('.callout-title')!.getBoundingClientRect();
        const label = node.querySelector('.callout-label')!.getBoundingClientRect();
        const body = node.querySelector('.callout-body')!.getBoundingClientRect();
        const style = getComputedStyle(node);
        return { left: title.left - body.left, right: header.right - label.right, below: body.top >= header.bottom, border: style.borderTopWidth, shadow: style.boxShadow };
      });
      expect(Math.abs(layout.left)).toBeLessThan(1);
      expect(Math.abs(layout.right)).toBeLessThan(1);
      expect(layout.below).toBe(true);
      expect(layout.border).toBe('0px');
      expect(layout.shadow).toBe('none');
      await header.focus();
      await header.press('Enter');
      await expect(body).toBeHidden();
      await header.press('Space');
      await expect(body).toBeVisible();
      await header.press('Enter');
      await expect(body).toBeHidden();
    };
    await verify('#article');
    await viewMode(page, 'Source');
    await viewMode(page, 'Preview');
    await verify('#article');
    await page.keyboard.press('Control+k');
    await verify('.search-page');
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 390, height: 844 });
    await verify('#article');
    await page.reload();
    await expect(page.locator('#article .callout-proof')).not.toHaveAttribute('open');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    expect(errors).toEqual([]);
  });

  test(`textbook boxes have full-width bodies in ${theme} reading, preview and search`, async ({ page }) => {
    const errors = await mock(page);
    await page.addInitScript(value => localStorage.setItem('kb:theme', JSON.stringify(value)), theme);
    const html = '<h1>Working with ideas</h1>' + ['definition', 'example', 'theorem', 'algorithm', 'remark', 'definition'].map(kind =>
      `<section class="callout callout-${kind}"><div class="callout-header"><span class="callout-title">${kind === 'algorithm' ? 'Projected gradient ascent with a constrained perturbation budget' : 'Gradient'}</span><span class="callout-label">${kind}</span></div><div class="callout-body"><p>A scalar function has a gradient.</p><div class="math display">\\nabla L = (2x,3)^\\top</div></div></section>`).join('');
    await page.route('**/api/note?*', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...note('research/ideas.md'), html }) }));
    await page.route('**/api/preview', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ html, toc: [] }) }));
    await page.goto('/notes/research/ideas');
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const verify = async (selector: string) => {
      const body = page.locator(selector);
      await expect(body.locator('.callout')).toHaveCount(6);
      await expect(body.locator('.katex')).toHaveCount(6);
      await expect(body.locator('.math-error')).toHaveCount(0);
      const boxes = await body.locator('.callout').evaluateAll(nodes => nodes.map(node => {
        const style = getComputedStyle(node);
        const header = node.querySelector('.callout-header')!.getBoundingClientRect();
        const paragraph = node.querySelector('p')!.getBoundingClientRect();
        const label = node.querySelector('.callout-label')!.getBoundingClientRect();
        const title = node.querySelector('.callout-title')!.getBoundingClientRect();
        return { background: style.backgroundColor, border: style.borderTopWidth, shadow: style.boxShadow, left: title.left - paragraph.left, right: header.right - label.right, row: Math.abs(label.top - title.top), below: paragraph.top >= header.bottom };
      }));
      expect(new Set(boxes.slice(0, 5).map(box => box.background)).size).toBe(5);
      expect(boxes[0].background).toBe(boxes[5].background);
      for (const box of boxes) {
        expect(box.border).toBe('0px');
        expect(box.shadow).toBe('none');
        expect(Math.abs(box.left)).toBeLessThan(1);
        expect(Math.abs(box.right)).toBeLessThan(1);
        expect(box.row).toBeLessThan(5);
        expect(box.below).toBe(true);
      }
    };
    await verify('#article');
    await viewMode(page, 'Source');
    await viewMode(page, 'Preview');
    await verify('#article');
    await page.keyboard.press('Control+k');
    await verify('.search-page');
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 390, height: 844 });
    await verify('#article');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    expect(errors).toEqual([]);
  });
}

test('invalid TeX remains readable and long equations do not widen mobile pages', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mock(page);
  const long = String.raw`\displaystyle ` + Array.from({ length: 50 }, (_, i) => `x_{${i}}`).join('+');
  const html = `<p>Invalid: <span class="math inline">\\invalidcommand{x}</span></p><div class="math display">${long}</div>`;
  await page.route('**/api/note?*', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...note('research/ideas.md'), html }) }));
  await page.goto('/notes/research/ideas');
  await expect(page.locator('.math-error')).toContainText('\\invalidcommand');
  await expect(page.locator('.math-error')).toHaveAttribute('title', /Undefined control sequence/);
  await expect(page.locator('.math.display .katex')).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('main')!.scrollWidth <= document.querySelector('main')!.clientWidth)).toBe(true);
});

test('creating a deeply nested page exposes all new folders without reloading', async ({ page }) => {
  await mock(page);
  const path = 'projects/example/research/experiments/ablation/finding.md';
  const folders = path.split('/').slice(0, -1);
  let saved = false;
  const savedNote = note(path, 'finding');
  await page.route('**/api/tree', route => {
    let nodes: any[] = [{ path, title: 'finding', directory: false }];
    for (let index = folders.length - 1; index >= 0; index--) {
      nodes = [{ path: folders.slice(0, index + 1).join('/'), title: folders[index], directory: true, children: nodes }];
    }
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ nodes: saved ? nodes : [], revision: saved ? 2 : 1 }) });
  });
  await page.route('**/api/note', route => {
    const body = route.request().postDataJSON();
    expect(body.path).toBe(path);
    expect(body.checksum).toBeNull();
    saved = true;
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...savedNote, content: body.content }) });
  });
  await page.route('**/api/note?*', route => {
    const requested = new URL(route.request().url()).searchParams.get('path');
    if (requested === path && !saved) return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ detail: 'Not saved yet' }) });
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(savedNote) });
  });
  await page.goto('/');
  await page.locator('#explorer-menu').click();
  await page.getByRole('button', { name: 'New note', exact: true }).click();
  await page.getByLabel('Note path', { exact: true }).fill(path);
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.getByRole('textbox', { name: 'Markdown source' })).toBeVisible();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const tree = page.getByRole('navigation', { name: 'Page tree' });
  for (const folder of folders) await expect(tree.getByRole('button', { name: folder, exact: true })).toHaveAttribute('aria-expanded', 'true');
  await expect(tree.getByRole('link', { name: 'finding', exact: true })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Breadcrumbs' })).toContainText('ablation');
  await expect(page).toHaveURL('/notes/' + path.slice(0, -3));
});

test('both sidebar edges resize, persist and reset', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await mock(page);
  await page.goto('/notes/research/ideas');
  await expect(page.locator('.page-header h1')).toBeVisible();
  const explorer = page.locator('#sidebar');
  const outline = page.locator('#page-rail');
  const leftHandle = page.getByRole('separator', { name: 'Resize left sidebar', exact: true });
  const rightHandle = page.getByRole('separator', { name: 'Resize right sidebar', exact: true });
  const initialLeft = (await explorer.boundingBox())!.width;
  const initialRight = (await outline.boundingBox())!.width;
  async function drag(handle: ReturnType<typeof page.locator>, delta: number) {
    const box = (await handle.boundingBox())!;
    const x = box.x + box.width / 2, y = box.y + 180;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + delta, y, { steps: 6 });
    await page.mouse.up();
  }
  await drag(leftHandle, 90);
  await drag(rightHandle, -70);
  await expect.poll(async () => (await explorer.boundingBox())!.width).toBe(initialLeft + 90);
  await expect.poll(async () => (await outline.boundingBox())!.width).toBe(initialRight + 70);
  await page.reload();
  await expect(leftHandle).toBeVisible();
  expect((await explorer.boundingBox())!.width).toBe(initialLeft + 90);
  expect((await outline.boundingBox())!.width).toBe(initialRight + 70);
  await drag(leftHandle, 30);
  await drag(rightHandle, -20);
  expect((await explorer.boundingBox())!.width).toBe(initialLeft + 120);
  expect((await outline.boundingBox())!.width).toBe(initialRight + 90);
  await page.getByRole('button', { name: 'Toggle left sidebar' }).click();
  await expect(leftHandle).toBeHidden();
  await page.getByRole('button', { name: 'Toggle left sidebar' }).click();
  expect((await explorer.boundingBox())!.width).toBe(initialLeft + 120);
  await leftHandle.dblclick();
  await rightHandle.dblclick();
  expect((await explorer.boundingBox())!.width).toBe(initialLeft);
  expect((await outline.boundingBox())!.width).toBe(initialRight);
  await expect(page.locator('body')).not.toHaveClass(/resizing-pane/);
});

for (const theme of ['light', 'dark'] as const) {
  test(`sidebar toggle icons follow the visible panels in ${theme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.setViewportSize({ width: 1440, height: 900 });
    await mock(page);
    await page.goto('/notes/research/ideas');
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const toggle = (side: string) => page.getByRole('button', { name: `Toggle ${side} sidebar`, exact: true });
    async function check(side: 'left' | 'right', open: boolean) {
      const button = toggle(side);
      await expect(button).toHaveAttribute('aria-expanded', String(open));
      await expect(button.locator('svg')).toHaveCount(1);
      const strip = button.locator('.sidebar-icon-fill');
      await expect(strip).toHaveCSS('fill', open ? await button.evaluate(el => getComputedStyle(el).color) : 'none');
      expect(await strip.evaluate(el => [6, 12, 18].map(x =>
        (el as SVGGeometryElement).isPointInFill(new DOMPoint(x, 12)),
      ))).toEqual(side === 'left' ? [true, false, false] : [false, false, true]);
    }
    await check('left', true);
    await check('right', true);
    await page.getByRole('separator', { name: 'Resize left sidebar' }).press('ArrowRight');
    await check('left', true);
    await toggle('left').click();
    await expect(toggle('left')).toBeFocused();
    await page.keyboard.press('Control+i');
    await check('right', false);
    await page.reload();
    await check('left', false);
    await check('right', false);
    await page.keyboard.press('Control+b');
    await check('left', true);
    await page.setViewportSize({ width: 390, height: 844 });
    await check('left', false);
    await toggle('right').click();
    await check('right', true);
    await page.keyboard.press('Control+b');
    await check('left', true);
    await check('right', false);
    await page.keyboard.press('Escape');
    await expect(toggle('left')).toBeFocused();
    await check('left', false);
    await page.setViewportSize({ width: 1440, height: 900 });
    await check('left', true);
    await check('right', false);
  });
}

test('sidebar resizing supports keyboard, constrains widths, and keeps mobile drawers', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await mock(page);
  await page.goto('/notes/research/ideas');
  const handle = page.getByRole('separator', { name: 'Resize left sidebar', exact: true });
  await handle.focus();
  await handle.press('ArrowRight');
  await expect(handle).toHaveAttribute('aria-valuenow', '270');
  await handle.press('Shift+ArrowRight');
  await expect(handle).toHaveAttribute('aria-valuenow', '320');
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 100);
  await page.mouse.down();
  await page.mouse.move(1390, box.y + 100);
  await page.mouse.up();
  expect((await page.locator('#sidebar').boundingBox())!.width).toBeLessThanOrEqual(600);
  await page.setViewportSize({ width: 940, height: 1000 });
  await expect.poll(async () => (await page.locator('.workspace').boundingBox())!.width).toBeGreaterThanOrEqual(320);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(handle).toBeHidden();
  await page.getByRole('button', { name: 'Toggle left sidebar' }).click();
  await expect(page.getByRole('navigation', { name: 'Page tree' })).toBeInViewport();
  expect((await page.locator('#sidebar').boundingBox())!.width).toBeLessThanOrEqual(390 * .8);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('sidebar drag snaps near responsive defaults', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await mock(page);
  await page.goto('/notes/research/ideas');
  await expect(page.locator('.page-header h1')).toBeVisible();
  async function drag(name: string, delta: number) {
    const handle = page.getByRole('separator', { name, exact: true });
    const box = (await handle.boundingBox())!;
    const x = box.x + box.width / 2, y = box.y + 120;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + delta, y, { steps: 4 });
    await page.mouse.up();
  }
  await drag('Resize left sidebar', 60);
  await drag('Resize left sidebar', -54);
  expect((await page.locator('#sidebar').boundingBox())!.width).toBe(260);
  await drag('Resize right sidebar', -50);
  await drag('Resize right sidebar', 44);
  expect((await page.locator('#page-rail').boundingBox())!.width).toBe(230);
  await page.reload();
  await expect(page.getByRole('separator', { name: 'Resize left sidebar' })).toBeVisible();
  expect((await page.locator('#sidebar').boundingBox())!.width).toBe(260);
  await page.setViewportSize({ width: 1000, height: 1000 });
  expect((await page.locator('#sidebar').boundingBox())!.width).toBe(220);
  expect((await page.locator('#page-rail').boundingBox())!.width).toBe(190);
  await drag('Resize left sidebar', 50);
  await drag('Resize left sidebar', -44);
  expect((await page.locator('#sidebar').boundingBox())!.width).toBe(220);
  await drag('Resize right sidebar', -50);
  await drag('Resize right sidebar', 44);
  expect((await page.locator('#page-rail').boundingBox())!.width).toBe(190);
  // Keyboard increments must still move freely through the snap range.
  const handle = page.getByRole('separator', { name: 'Resize left sidebar' });
  await handle.focus();
  await handle.press('ArrowRight');
  await expect(handle).toHaveAttribute('aria-valuenow', '230');
});

test('middle click closes only the pointed KB tab without opening a browser tab', async ({ page, context }) => {
  await mock(page);
  await page.goto('/notes/research/ideas');
  await openRelatedTab(page);
  const tabs = page.getByRole('navigation', { name: 'Open notes' });
  await tabs.getByRole('link', { name: 'Working with ideas' }).click({ button: 'middle' });
  await expect(tabs.getByRole('link', { name: 'Working with ideas' })).toHaveCount(0);
  await expect(page).toHaveURL('/notes/research/related');
  expect(context.pages()).toHaveLength(1);
  await tabs.getByRole('link', { name: 'Related thought' }).click({ button: 'middle' });
  await expect(page).toHaveURL('/notes/index');
  await expect(tabs.getByRole('link', { name: 'Related thought' })).toHaveCount(0);
});

test('delivered tab shortcuts close, restore and navigate while preserving drafts', async ({ page }) => {
  await mock(page);
  await page.goto('/notes/research/ideas');
  await openRelatedTab(page);
  await edit(page, 'Preserve this draft');
  await page.keyboard.press('Control+w');
  await expect(page).toHaveURL('/notes/research/ideas');
  await expect(page.getByRole('navigation', { name: 'Open notes' }).getByRole('link', { name: 'Related thought' })).toHaveCount(0);
  await page.keyboard.press('Control+Shift+t');
  await expect(page).toHaveURL('/notes/research/related');
  await expect(page.getByRole('textbox', { name: 'Markdown source' })).toHaveText('Preserve this draft');
  await page.keyboard.press('Control+Shift+Tab');
  await expect(page).toHaveURL('/notes/research/ideas');
  await page.keyboard.press('Control+Tab');
  await expect(page).toHaveURL('/notes/research/related');
  await page.keyboard.press('Control+PageUp');
  await expect(page).toHaveURL('/notes/research/ideas');
  await page.keyboard.press('Control+PageDown');
  await expect(page).toHaveURL('/notes/research/related');
  await page.keyboard.press('Control+1');
  await expect(page).toHaveURL('/notes/research/ideas');
  await page.keyboard.press('Control+9');
  await expect(page).toHaveURL('/notes/research/related');
  await page.keyboard.press('Control+t');
  await expect(page).toHaveURL('/notes/index');
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.keyboard.press('Control+w');
  await expect(page).toHaveURL('/notes/research/related');
  await page.keyboard.press('Meta+w');
  await expect(page).toHaveURL('/notes/research/ideas');
  await page.keyboard.press('Meta+Shift+t');
  await expect(page.getByRole('textbox', { name: 'Markdown source' })).toHaveText('Preserve this draft');
});

// Move the trailing item before its neighbor and observe the neighbor while the pointer is held.
async function dragBefore(page: Page, handle: Locator, neighbor: Locator, axis: 'x' | 'y') {
  const source = (await handle.boundingBox())!;
  const target = (await neighbor.boundingBox())!;
  const movement = axis === 'x' ? source.width : source.height;
  const start = target[axis];
  const observation = await neighbor.evaluateHandle((element, { axis, start, movement }) => {
    let intermediate = false;
    let frame = 0;
    function sample() {
      const displacement = element.getBoundingClientRect()[axis] - start;
      intermediate ||= displacement > 1 && displacement < movement - 1;
      frame = requestAnimationFrame(sample);
    }
    sample();
    return { intermediate: () => intermediate, stop: () => cancelAnimationFrame(frame) };
  }, { axis, start, movement });
  try {
    await page.mouse.move(source.x + 8, source.y + 12);
    await page.mouse.down();
    await page.mouse.move(target.x + 5, target.y + 5, { steps: 8 });
    await expect.poll(() => observation.evaluate(sample => sample.intermediate())).toBe(true);
  } finally {
    await page.mouse.up();
    await observation.evaluate(sample => sample.stop());
    await observation.dispose();
  }
}

test('dragging a tab before its neighbor preserves the new order across reload', async ({ page }) => {
  await mock(page);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/notes/research/ideas');
  await openRelatedTab(page);
  const tabs = page.getByRole('navigation', { name: 'Open notes' });
  const links = tabs.getByRole('link');
  await expect(links).toHaveText(['Working with ideas', 'Related thought']);
  await dragBefore(page, tabs.getByRole('link', { name: 'Related thought' }),
    tabs.getByRole('link', { name: 'Working with ideas' }), 'x');
  await expect(links).toHaveText(['Related thought', 'Working with ideas']);
  await expect(page.locator('.page-header h1')).toHaveText('Related thought');
  await page.reload();
  await expect(links).toHaveText(['Related thought', 'Working with ideas']);
  await page.keyboard.press('Control+2');
  await expect(page.locator('.page-header h1')).toHaveText('Working with ideas');
});

test('dropping a tab on the right reading edge shows both notes side by side', async ({ page }) => {
  const errors = await mock(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/notes/research/ideas');
  const draft = 'Keep this unsaved idea through the split';
  await edit(page, draft);
  await openRelatedTab(page);
  await expect(page.locator('.page-header h1')).toHaveText('Related thought');
  const reader = page.locator('#main');
  const bounds = (await reader.boundingBox())!;
  await page.getByRole('navigation', { name: 'Open notes' }).getByRole('link', { name: 'Working with ideas' }).dragTo(reader, {
    targetPosition: { x: Math.floor(bounds.width - 16), y: Math.floor(bounds.height / 2) },
  });
  const left = page.locator('.split-pane .page-header h1').filter({ hasText: /^Related thought$/ });
  const right = page.locator('.split-pane .page-header h1').filter({ hasText: /^Working with ideas$/ });
  async function expectSplit() {
    await expect(left).toBeInViewport();
    await expect(right).toBeInViewport();
    for (const pane of await page.locator('.split-pane').all()) {
      const currentCrumb = pane.getByRole('navigation', {name:'Breadcrumbs'}).locator('.crumb-current');
      await expect(currentCrumb).toHaveText(await pane.getByRole('heading', {level:1}).first().innerText());
    }
    const leftTitle = (await left.boundingBox())!;
    const rightTitle = (await right.boundingBox())!;
    expect(leftTitle.x + leftTitle.width).toBeLessThanOrEqual(rightTitle.x);
  }
  await expectSplit();
  await page.reload();
  await expectSplit();
  await page.locator('.tab-link').getByText('Working with ideas', { exact: true }).click();
  await expect(page.locator('.split-pane.is-focused').getByRole('textbox', { name: 'Markdown source' })).toHaveText(draft);
  expect(errors).toEqual([]);
});

type PaneBox = NonNullable<Awaited<ReturnType<Locator['boundingBox']>>>;

async function paneBox(pane: Locator): Promise<PaneBox> {
  await expect(pane).toBeVisible();
  return (await pane.boundingBox())!;
}

async function splitPane(page: Page, pane: Locator, edge: 'right' | 'bottom') {
  const panes = page.locator('.split-pane');
  const ids = await panes.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-pane-id')));
  await pane.locator('.tab-link').click({ button: 'right' });
  await page.getByRole('button', { name: `Split ${edge}`, exact: true }).click();
  await expect(panes).toHaveCount(ids.length + 1);
  const newPane = page.locator('.split-pane' + ids.map(id => `:not([data-pane-id="${id}"])`).join(''));
  return fixedPane(newPane);
}

async function fixedPane(pane: Locator) {
  return pane.page().locator(`.split-pane[data-pane-id="${await pane.getAttribute('data-pane-id')}"]`);
}

test('Open in split view keeps the source visible alongside the linked note', async ({ page }) => {
  await mock(page);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/notes/research/ideas');
  await page.locator('#article').getByRole('link', { name: 'related thought' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Open in split view' }).click();
  const panes = page.locator('.split-pane');
  await expect(panes).toHaveCount(2);
  await expect(panes.first().locator('.page-header h1')).toHaveText('Working with ideas');
  await expect(panes.last().locator('.page-header h1')).toHaveText('Related thought');
});

test('keyboard users can open a Search result in split view', async ({ page }) => {
  await mock(page);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/notes/research/ideas');
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog', { name: 'Search Shelf' });
  await dialog.getByRole('searchbox').fill('Related thought');
  const result = dialog.getByRole('navigation', { name: 'Search results' }).getByRole('link', { name: /Related thought/ });
  await expect(result).toBeVisible();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(result).toBeFocused();
  await page.keyboard.press('Shift+F10');
  await expect(dialog.getByRole('menuitem', { name: 'Open in new tab' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(dialog.getByRole('menuitem', { name: 'Open in split view' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(page.locator('.split-pane .page-header h1')).toHaveText(['Working with ideas', 'Related thought']);
});

test('note link gestures use the originating split pane', async ({ page }) => {
  await mock(page);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/notes/research/ideas');
  const left = await fixedPane(page.locator('.split-pane'));
  const right = await splitPane(page, left, 'right');
  await right.locator('.page-header h1').click();
  await left.locator('article').getByRole('link', { name: 'related thought' }).click({ button: 'middle' });
  await expect(left.locator('.tab-link')).toHaveText(['Working with ideas', 'Related thought']);
  await expect(left.locator('.page-header h1')).toHaveText('Working with ideas');
  await expect(right.locator('.tab-link')).toHaveText(['Working with ideas']);
  await right.locator('article').getByRole('link', { name: 'related thought' }).click();
  await expect(right.locator('.tab-link')).toHaveText(['Related thought']);
  await expect(right.locator('.page-header h1')).toHaveText('Related thought');
  await expect(left.locator('.page-header h1')).toHaveText('Working with ideas');
});

const fieldNote = {
  ...note('field/observations.md', 'Field observations'),
  html: '<h1 id="note-title">Field observations</h1><h2 id="capture">Field readings</h2><p>Survey totals.</p><section class="footnotes"><ol><li id="fn1">Field citation</li></ol></section>',
  toc: [{ id: 'capture', title: 'Field readings', level: 2 }],
  backlinks: [{ path: 'research/ideas.md', title: 'Working with ideas' }],
  diagnostics: [{ severity: 'warning', rule: 'field-test', message: 'Check the survey totals.' }],
  modified: '2021-08-03T12:00:00Z',
  metadata: {
    title: 'Field observations', type: 'log', status: 'stable', tags: ['fieldwork'],
    verified: { by: 'human:reader', at: '2021-08-03T12:00:00Z' },
    sources: ['https://example.com/field'],
  },
};

async function openSplitNotes(page: Page) {
  const errors = await mock(page);
  const ideasPath = 'research/ideas.md';
  const ideas = note(ideasPath);
  const nodes = [ideas, fieldNote].map(item => ({
    path: item.path.split('/')[0], title: item.path === ideasPath ? 'Research' : 'Field',
    directory: true, children: [{ path: item.path, title: item.metadata.title, directory: false }],
  }));
  await page.route('**/api/tree', route => route.fulfill({ json: { revision: '1', nodes } }));
  await page.route('**/api/note?*', route => {
    const path = new URL(route.request().url()).searchParams.get('path');
    if (path === fieldNote.path) return route.fulfill({ json: fieldNote });
    if (path === ideasPath) return route.fulfill({ json: {
      ...ideas, html: ideas.html.replace('/notes/research/related">related thought', '/notes/field/observations">Field observations'),
    } });
    return route.fallback();
  });
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/notes/research/ideas');
  const left = await fixedPane(page.locator('.split-pane'));
  const right = await splitPane(page, left, 'right');
  await right.locator('article').getByRole('link', { name: fieldNote.metadata.title, exact: true }).click();
  await expect(right.locator('.page-header h1')).toHaveText(fieldNote.metadata.title);
  return { left, right, ideas, errors };
}

test('split page components keep metadata, sources and breadcrumb paths per note', async ({ page }) => {
  const { left, right, ideas, errors } = await openSplitNotes(page);
  async function checkPages() {
    for (const [pane, item, folder] of [[left, ideas, 'Research'], [right, fieldNote, 'Field']] as const) {
      const header = pane.locator('.page-header');
      await expect(header.locator('h1')).toHaveText(item.metadata.title);
      const crumbs = pane.getByRole('navigation', { name: 'Breadcrumbs' });
      await expect(crumbs).toHaveText('Home' + folder + item.metadata.title);
      await expect(crumbs.getByRole('link', { name: folder })).toHaveAttribute('href', '/notes/' + folder.toLowerCase() + '/index');
      await expect(header.locator('.type-badge')).toHaveText(item.metadata.type);
      await expect(header.locator('.edited-date')).toContainText(item.modified.slice(0, 4));
      await expect(header.locator('.metadata-panel dt').filter({ hasText: /^tags$/ }).locator('+ dd li')).toHaveText(item.metadata.tags);
      await expect(pane.locator('.sources-panel a')).toHaveAttribute('href', item.metadata.sources[0]);
    }
    await expect(right.locator('.page-facts')).toContainText('Human-reviewed');
    await expect(right.locator('.page-facts')).toContainText('stable');
    await expect(left.locator('.verification, .lifecycle')).toHaveCount(0);
  }
  await checkPages();
  await expect(right.locator('.diagnostics')).toContainText('Check the survey totals.');
  await expect(left.locator('.diagnostics')).toHaveCount(0);
  await expect(right.locator('article details summary')).toHaveText('Footnotes (1)');
  await expect(right.locator('.footnotes')).toContainText('Field citation');
  await expect(left.locator('article .diagram svg')).toBeVisible();
  const outline = page.getByRole('navigation', { name: 'On this page', exact: true });
  await expect(outline.getByRole('link')).toHaveText(['Field readings']);
  await expect(page.locator('.backlinks a')).toHaveText([ideas.metadata.title]);
  await left.locator('.sources-panel summary').click();
  await expect(left.locator('.sources-panel a')).toBeVisible();
  await right.locator('.tab-link').filter({ hasText: fieldNote.metadata.title }).click();
  await expect(left.locator('.sources-panel a')).toBeVisible();
  await expect(right.locator('.sources-panel a')).toBeHidden();
  await left.getByText('Metadata', { exact: true }).click();
  await expect(left.locator('.metadata-panel dt').filter({ hasText: /^sources$/ })).toHaveCount(0);
  await expect(left.locator('.metadata-panel dd').filter({ hasText: 'thinking' })).toBeVisible();
  await checkPages();
  await left.locator('.page-header h1').click();
  await expect(outline.getByRole('link')).toHaveText(['Capture what matters', 'Make connections']);
  await expect(page.locator('.backlinks a')).toHaveText(['Related thought']);
  expect(errors).toEqual([]);
});

test('citations reveal and focus the bibliography entry in the originating view', async ({ page }) => {
  const errors = await mock(page);
  const item = note('research/ideas.md');
  const source = 'Field methods';
  const citation = '<a class="kb-citation" title="Field methods" href="#kb-source:abcd-1">[1]</a>';
  const html = `<p>Evidence ${citation}</p>${'<p>Survey observations.</p>'.repeat(60)}
    <details class="sources-panel"><summary>Sources (1)</summary><ol>
    <li id="kb-source:abcd-1"><a href="https://example.com/field">${source}</a></li></ol></details>`;
  await page.route('**/api/note?path=research%2Fideas.md', route => route.fulfill({ json: { ...item, html } }));
  await page.setViewportSize({ width: 1500, height: 800 });
  await page.goto('/notes/research/ideas');
  const left = await fixedPane(page.locator('.split-pane'));
  const right = await splitPane(page, left, 'right');
  async function checkJump(view: Locator) {
    const entry = view.locator('.sources-panel li');
    await expect(view.locator('.sources-panel')).toHaveCount(1);
    await expect(entry).toBeFocused();
    await expect(entry).toBeInViewport();
    await expect(entry.getByRole('link')).toHaveText(source);
  }
  await left.locator('.kb-citation').click();
  await checkJump(left);
  await expect(right.locator('.sources-panel li')).toBeHidden();
  await right.locator('.kb-citation').focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(right.locator('.kb-citation')).toBeFocused();
  expect(await right.locator('.kb-citation').evaluate(node => getComputedStyle(node, '::after').content)).toContain(source);
  await expect(right.locator('.kb-citation')).toHaveAccessibleDescription(source);
  await page.keyboard.press('Enter');
  await checkJump(right);
  await page.keyboard.press('Control+k');
  const preview = page.getByRole('region', { name: 'Page preview' });
  await preview.locator('.kb-citation').click();
  await checkJump(preview);
  expect(errors).toEqual([]);
});

test('rich edits preserve authored and newly typed citation keys through save and preview', async ({ page }) => {
  const errors = await mock(page);
  const item = note('research/ideas.md');
  const yaml = '---\ntitle: Working with ideas\nsources:\n  field_1:\n    title: Field methods\n    resource: https://example.com/field\n---\n\n';
  const content = yaml + 'Survey [@field_1] and [@@field_1].\n';
  await page.route('**/api/note?path=research%2Fideas.md', route => route.fulfill({ json: { ...item, content } }));
  const html = '<p>Survey <a class="kb-citation" title="Field methods" href="#kb-source:abcd-1">[1]</a>.</p>'
    + '<details class="sources-panel"><summary>Sources (1)</summary><ol><li id="kb-source:abcd-1">Field methods</li></ol></details>';
  await page.route('**/api/preview', route => route.fulfill({ json: { html, toc: [] } }));
  await page.goto('/notes/research/ideas');
  await viewMode(page, 'Edit');
  const paragraph = page.getByRole('textbox', { name: 'Rich text editor' }).locator('p');
  await paragraph.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Later [@field_1].');
  const expected = yaml + 'Survey [@field_1] and [@@field_1]. Later [@field_1].\n';
  const preview = page.waitForRequest(request => request.url().endsWith('/api/preview'));
  await viewMode(page, 'Preview');
  expect((await preview).postDataJSON().content).toBe(expected);
  await page.locator('#article .kb-citation').click();
  await expect(page.locator('.sources-panel')).toHaveCount(1);
  await expect(page.locator('.sources-panel li')).toBeFocused();
  await viewMode(page, 'Edit');
  const saved = page.waitForRequest(request => request.url().endsWith('/api/note') && request.method() === 'POST');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  expect((await saved).postDataJSON().content).toBe(expected);
  expect(errors).toEqual([]);
});

test('split page components dispatch favorite and both copy actions from the pointed pane', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const { left, right, ideas, errors } = await openSplitNotes(page);
  const favorites = page.getByRole('navigation', { name: 'Favorites' });
  await left.getByRole('button', { name: 'Add to favorites' }).click();
  await expect(favorites.getByRole('link')).toHaveText(ideas.metadata.title);
  await expect(right.getByRole('button', { name: 'Add to favorites' })).toHaveAttribute('aria-pressed', 'false');
  for (const [pane, other, item] of [[right, left, fieldNote], [left, right, ideas]] as const) {
    for (const [label, expected] of [['Copy', item.content], ['Copy link', new URL('/notes/' + item.path.slice(0, -3), page.url()).href]]) {
      await other.locator('.page-header h1').click();
      await expect(other).toHaveClass(/is-focused/);
      await pane.getByRole('button', { name: label, exact: true }).click();
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(expected);
    }
  }
  expect(errors).toEqual([]);
});

test('split page components share drafts and keep document IDs unique for the same note', async ({ page }) => {
  const errors = await mock(page);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/notes/research/ideas');
  const left = await fixedPane(page.locator('.split-pane'));
  const right = await splitPane(page, left, 'right');
  for (const focused of [left, right]) {
    await focused.locator('.page-header h1').click();
    await expect(focused).toHaveClass(/is-focused/);
    for (const pane of [left, right]) {
      await expect(pane.locator('.page-header h1')).toHaveText('Working with ideas');
      await expect(pane.locator('article h2')).toHaveText(['Capture what matters', 'Make connections']);
      await expect(pane.locator('article .diagram svg')).toBeVisible();
    }
    const ids = await page.locator('[id]').evaluateAll(nodes => nodes.map(node => node.id));
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    await page.getByRole('navigation', { name: 'On this page', exact: true }).getByRole('link', { name: 'Capture what matters' }).click();
    await expect(focused.getByRole('heading', { name: 'Capture what matters' })).toBeFocused();
  }
  await viewMode(left, 'Source');
  await replaceSource(page, 'Unpublished shared draft', left);
  await expect(right.locator('article')).toHaveText('Unpublished draft');
  await viewMode(right, 'Edit');
  await expect(right.getByRole('textbox', { name: 'Rich text editor' })).toHaveText('Unpublished shared draft');
  await expect(left.getByRole('textbox', { name: 'Markdown source' })).toHaveText('Unpublished shared draft');
  expect(errors).toEqual([]);
});

test('split page components route Edit and Source to independent drafts', async ({ page }) => {
  const { left, right, ideas, errors } = await openSplitNotes(page);
  await viewMode(left, 'Edit');
  const rich = left.getByRole('textbox', { name: 'Rich text editor' });
  await rich.locator('p').last().click();
  await page.keyboard.press('End');
  await page.keyboard.insertText(' Field-independent rich edit.');
  await viewMode(right, 'Source');
  const source = right.getByRole('textbox', { name: 'Markdown source' });
  await replaceSource(page, 'Second pane source draft', right);
  const drafts = () => page.evaluate(() => JSON.parse(localStorage.getItem('kb:drafts') || '{}'));
  await expect.poll(drafts).toMatchObject({
    [ideas.path]: { content: expect.stringContaining('Field-independent rich edit.') },
    [fieldNote.path]: { content: 'Second pane source draft' },
  });
  await left.getByRole('textbox', { name: 'Change summary' }).fill('Clarify the idea');
  await expect(right.getByRole('textbox', { name: 'Change summary' })).toHaveValue('');
  await left.locator('.page-header h1').click();
  await viewMode(left, 'Source');
  await expect(left.getByRole('textbox', { name: 'Markdown source' })).toContainText('Field-independent rich edit.');
  await expect(source).toHaveText('Second pane source draft');
  const validation = page.waitForRequest(request => request.url().endsWith('/api/validate'));
  await right.getByRole('button', { name: 'Validate', exact: true }).click();
  expect((await validation).postDataJSON()).toMatchObject({ path: fieldNote.path, content: 'Second pane source draft' });
  await expect(right.locator('.diagnostics')).toContainText('Final newline added.');
  await expect(left.locator('.diagnostics')).toHaveCount(0);
  await right.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect.poll(drafts).toEqual({ [ideas.path]: expect.objectContaining({ content: expect.stringContaining('Field-independent rich edit.') }) });
  const saving = page.waitForRequest(request => request.url().endsWith('/api/note') && request.method() === 'POST');
  await left.getByRole('button', { name: 'Save', exact: true }).click();
  expect((await saving).postDataJSON()).toMatchObject({
    path: ideas.path, checksum: ideas.checksum, summary: 'Clarify the idea', content: expect.stringContaining('Field-independent rich edit.'),
  });
  await expect.poll(drafts).toEqual({});
  await expect(right.locator('.page-header h1')).toHaveText(fieldNote.metadata.title);
  expect(errors).toEqual([]);
});

test('split page components keep mobile outlines and generated-page restrictions local', async ({ page }) => {
  const { left, right, errors } = await openSplitNotes(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await left.locator('.mobile-outline summary').click();
  await left.getByRole('navigation', { name: 'Mobile page outline' }).getByRole('link', { name: 'Capture what matters' }).click();
  await expect(left.getByRole('heading', { name: 'Capture what matters' })).toBeFocused();
  await expect(right.locator('.mobile-outline')).not.toHaveAttribute('open', '');
  await right.getByRole('navigation', { name: 'Breadcrumbs' }).getByRole('link', { name: 'Home' }).click();
  await expect(right.getByText('Generated page · read only')).toBeVisible();
  await right.getByLabel('View mode', { exact: true }).click();
  await expect(right.getByRole('menuitemradio', { name: 'Edit', exact: true })).toBeDisabled();
  await right.getByRole('menuitemradio', { name: 'Source', exact: true }).click();
  await expect(right.getByRole('textbox', { name: 'Markdown source' })).toHaveAttribute('contenteditable', 'false');
  await expect(right.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
  await viewMode(left, 'Edit');
  await expect(left.getByRole('textbox', { name: 'Rich text editor' })).toHaveAttribute('contenteditable', 'true');
  await expect(right.getByRole('textbox', { name: 'Markdown source' })).toHaveAttribute('contenteditable', 'false');
  expect(errors).toEqual([]);
});

function expectBox(actual: PaneBox, before: PaneBox, delta: Partial<PaneBox> = {}) {
  for (const key of ['x', 'y', 'width', 'height'] as const) {
    expect(Math.abs(actual[key] - before[key] - (delta[key] ?? 0)), key).toBeLessThan(2);
  }
}

async function mouseDrag(page: Page, x: number, y: number, dx: number, dy = 0) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 8 });
  await page.mouse.up();
}

test('split dividers follow the whole T-junction and then only the top segment of a column-first grid', async ({ page }) => {
  await mock(page);
  await page.setViewportSize({ width: 1680, height: 1000 });
  await page.goto('/notes/research/ideas');
  const a = await fixedPane(page.locator('.split-pane'));
  const b = await splitPane(page, a, 'right');
  const c = await splitPane(page, a, 'bottom');
  const [a0, b0, c0] = await Promise.all([a, b, c].map(paneBox));
  const seam = (a0.x + a0.width + b0.x) / 2;
  await mouseDrag(page, seam, a0.y + a0.height / 2, 70);
  expectBox(await paneBox(a), a0, { width: 70 });
  expectBox(await paneBox(b), b0, { x: 70, width: -70 });
  expectBox(await paneBox(c), c0, { width: 70 });

  const d = await splitPane(page, b, 'bottom');
  const panes = [a, b, c, d];
  const before = await Promise.all(panes.map(paneBox));
  expect(Math.abs(before[2].y - before[3].y)).toBeLessThan(2);
  expect(Math.abs(before[1].x - before[3].x)).toBeLessThan(2);
  await mouseDrag(page, seam + 70, a0.y + a0.height / 2, -110);
  const moved = await Promise.all(panes.map(paneBox));
  expectBox(moved[0], before[0], { width: -110 });
  expectBox(moved[1], before[1], { x: -110, width: 110 });
  expectBox(moved[2], before[2]);
  expectBox(moved[3], before[3]);
  // The staggered vertical seams now join the two horizontal segments at a T.
  await mouseDrag(page, moved[0].x + moved[0].width / 2, moved[2].y, 0, 40);
  const saved = await Promise.all(panes.map(paneBox));
  expectBox(saved[0], moved[0], { height: 40 });
  expectBox(saved[1], moved[1], { height: 40 });
  expectBox(saved[2], moved[2], { y: 40, height: -40 });
  expectBox(saved[3], moved[3], { y: 40, height: -40 });
  await page.reload();
  for (const [i, pane] of panes.entries()) expectBox(await paneBox(pane), saved[i]);

  const layout = page.locator('.split-layout');
  const workspace = await paneBox(layout);
  const sidebar = await paneBox(page.getByRole('separator', { name: 'Resize left sidebar' }));
  await mouseDrag(page, sidebar.x + sidebar.width / 2, sidebar.y + 120, 80);
  const resized = await paneBox(layout);
  expectBox(resized, workspace, { x: 80, width: -80 });
  async function expectProportions(area: PaneBox) {
    const sx = area.width / workspace.width, sy = area.height / workspace.height;
    for (const [i, pane] of panes.entries()) {
      expectBox(await paneBox(pane), {
        x: area.x + (saved[i].x - workspace.x) * sx,
        y: area.y + (saved[i].y - workspace.y) * sy,
        width: saved[i].width * sx,
        height: saved[i].height * sy,
      });
    }
  }
  await expectProportions(resized);
  await page.setViewportSize({ width: 1460, height: 800 });
  await expectProportions(await paneBox(layout));
});

test('split divider at a T-junction moves the shared span up to the next crossing', async ({ page }) => {
  await mock(page);
  await page.setViewportSize({ width: 1680, height: 1000 });
  await page.goto('/notes/research/ideas');
  const a = await fixedPane(page.locator('.split-pane'));
  const b = await splitPane(page, a, 'right');
  const c = await splitPane(page, a, 'bottom');
  const d = await splitPane(page, b, 'bottom');
  const e = await splitPane(page, a, 'bottom');
  const [a1, b1, c1, d1, e1] = await Promise.all([a, b, c, d, e].map(paneBox));
  const shared = (a1.x + a1.width + b1.x) / 2;
  await mouseDrag(page, shared, a1.y + a1.height / 2, -50);
  expectBox(await paneBox(a), a1, { width: -50 });
  expectBox(await paneBox(e), e1, { width: -50 });
  expectBox(await paneBox(b), b1, { x: -50, width: 50 });
  expectBox(await paneBox(c), c1);
  expectBox(await paneBox(d), d1);
});

test.describe('split divider input', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test('horizontal split divider responds to touch and keyboard and clamps the lower pane', async ({ page }) => {
    await mock(page);
    await page.goto('/notes/research/ideas');
    const top = await fixedPane(page.locator('.split-pane'));
    const bottom = await splitPane(page, top, 'bottom');
    const t = await paneBox(top), b = await paneBox(bottom);
    const x = t.x + t.width / 2, y = (t.y + t.height + b.y) / 2;
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + 60 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } finally {
      await cdp.detach();
    }
    expectBox(await paneBox(top), t, { height: 60 });
    expectBox(await paneBox(bottom), b, { y: 60, height: -60 });
    const divider = page.getByRole('separator', { name: 'Resize pane heights' });
    await divider.press('ArrowUp');
    await expect(divider).toBeFocused();
    const keyboard = await paneBox(top);
    expectBox(keyboard, t, { height: 50 });
    const currentY = (keyboard.y + keyboard.height + (await paneBox(bottom)).y) / 2;
    await mouseDrag(page, x, currentY, 0, b.y + b.height - currentY);
    const clamped = await paneBox(bottom);
    expect(Math.abs(clamped.height - 80)).toBeLessThan(2);
    const expanded = await paneBox(top);
    const boundary = (expanded.y + expanded.height + clamped.y) / 2;
    await mouseDrag(page, x, boundary, 0, clamped.height + 30);
    expectBox(await paneBox(bottom), clamped);
    await divider.press('ArrowUp');
    expect((await paneBox(bottom)).height).toBeGreaterThan(clamped.height);
  });
});

test('sidebar panels animate into the new same-side order and retain it across reload', async ({ page }) => {
  const errors = await mock(page);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/notes/research/ideas');
  const stack = page.locator('#right-panels');
  const labels = stack.locator('.panel-title');
  await expect(labels).toHaveText(['TOC', 'Backlinks', 'Connections']);
  const backlinks = stack.locator('[data-panel="backlinks"] .panel-header');
  const connections = stack.locator('[data-panel="connections"] .panel-header');
  await dragBefore(page, connections, backlinks, 'y');
  await expect(labels).toHaveText(['TOC', 'Connections', 'Backlinks']);
  expect(errors).toEqual([]);
  await page.reload();
  await expect(labels).toHaveText(['TOC', 'Connections', 'Backlinks']);
});

test('sidebar panels share headers and drag between sides with saved positions', async ({ page }) => {
  await mock(page);
  await page.goto('/notes/research/ideas');
  await expect(page.locator('.sidebar-panel .panel-header')).toHaveCount(4);
  await page.locator('[data-panel="explorer"] .panel-header').dragTo(page.locator('[data-panel="toc"] .panel-header'), { sourcePosition: { x: 8, y: 12 } });
  await expect(page.locator('#right-panels > [data-panel="explorer"]')).toBeVisible();
  await expect(page.locator('#left-panels .panel-empty')).toBeVisible();
  await page.locator('[data-panel="toc"] .panel-header').dragTo(page.locator('#left-panels'), { sourcePosition: { x: 8, y: 12 } });
  await expect(page.locator('#left-panels > [data-panel="toc"]')).toBeVisible();
  await page.reload();
  await expect(page.locator('#right-panels > [data-panel="explorer"]')).toBeVisible();
  await expect(page.locator('#left-panels > [data-panel="toc"]')).toBeVisible();
  await page.getByRole('button', { name: 'TOC', exact: true }).click();
  await expect(page.locator('#panel-body-toc')).toBeHidden();
  await page.getByRole('button', { name: 'TOC', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'On this page' })).toBeVisible();
  await page.getByRole('button', { name: 'Connections', exact: true }).click();
  await expect(page.locator('.knowledge-graph')).toBeVisible();
});

test('connections show their count in the header and directed edges without a footer', async ({ page }) => {
  await mock(page);
  await page.goto('/notes/research/ideas');
  await expect(page.locator('[data-panel="connections"] .panel-count')).toHaveText('1');
  await expect(page.locator('#panel-body-connections')).toBeHidden();
  await page.getByRole('button', { name: 'Connections', exact: true }).click();
  const graph = page.locator('.knowledge-graph');
  await expect(graph.locator('.graph-node-current')).toHaveAccessibleName('Open Working with ideas');
  await expect(graph.locator('.graph-node')).toHaveCount(2);
  for (const hit of await graph.locator('.graph-hit').all()) {
    await expect(hit).toHaveCSS('fill', 'rgba(0, 0, 0, 0)');
    await expect(hit).toHaveCSS('stroke', 'none');
    await expect(hit).toHaveCSS('pointer-events', 'all');
  }
  const edge = graph.locator('.graph-edge');
  await expect(edge).toHaveAttribute('data-source', 'research/ideas.md');
  await expect(edge).toHaveAttribute('data-target', 'research/related.md');
  await expect(edge).toHaveAttribute('marker-end', /url\(#graph-arrow-/);
  await expect(edge).not.toHaveAttribute('marker-start');
  await expect(edge).toHaveAttribute('d', /^M.+ L.+/);
  await expect(graph.locator('marker path')).toHaveAttribute('fill', 'context-stroke');
  await expect(page.locator('#graph-panel footer')).toHaveCount(0);
  await expect(page.locator('.graph-caption')).toHaveCount(0);
  await expect(page.locator('#graph-panel')).not.toContainText('Select a note');
  const related = graph.getByRole('link', { name: 'Open Related thought', exact: true });
  await related.focus();
  await related.press('Enter');
  await expect(page).toHaveURL('/notes/research/related');
});

test('reciprocal connections share one line with two arrowheads and count both directions', async ({ page }) => {
  const errors = await mock(page);
  await page.route('**/api/graph?*', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({
    nodes: [{ id: 'research/ideas.md', title: 'Working with ideas' }, { id: 'research/related.md', title: 'Related thought' }],
    edges: [{ source: 'research/ideas.md', target: 'research/related.md' }, { source: 'research/related.md', target: 'research/ideas.md' }],
  }) }));
  await page.goto('/notes/research/ideas');
  await expect(page.locator('[data-panel="connections"] .panel-count')).toHaveText('2');
  await page.getByRole('button', { name: 'Connections', exact: true }).click();
  const edges = page.locator('.graph-edge');
  await expect(edges).toHaveCount(1);
  await expect(edges).toHaveAttribute('marker-start', /url\(#graph-arrow-/);
  await expect(edges).toHaveAttribute('marker-end', await edges.getAttribute('marker-start') as string);
  await expect(page.locator('.knowledge-graph marker')).toHaveAttribute('orient', 'auto-start-reverse');
  const before = await edges.first().getAttribute('d');
  await page.getByRole('separator', { name: 'Resize right sidebar' }).press('ArrowLeft');
  await expect(edges.first()).not.toHaveAttribute('d', before!);
  await page.getByRole('button', { name: 'Connections', exact: true }).click();
  await expect(page.locator('[data-panel="connections"] .panel-count')).toHaveText('2');
  expect(errors).toEqual([]);
});

test('whole panel headers toggle without intercepting their controls', async ({ page }) => {
  await mock(page);
  await page.goto('/notes/research/ideas');
  await expect(page.locator('.panel-grip')).toHaveCount(0);
  await expect(page.locator('.sidebar-panel .pane-menu')).toHaveCount(1);
  const header = page.locator('[data-panel="toc"] .panel-header');
  const bounds = (await header.boundingBox())!;
  await header.click({ position: { x: bounds.width - 15, y: bounds.height / 2 } });
  await expect(page.locator('#panel-body-toc')).toBeHidden();
  await header.click({ position: { x: bounds.width - 15, y: bounds.height / 2 } });
  await expect(page.locator('#panel-body-toc')).toBeVisible();
  await page.getByRole('button', { name: 'TOC', exact: true }).press('Space');
  await expect(page.locator('#panel-body-toc')).toBeHidden();
  await page.locator('#filter-tree').click();
  await expect(page.locator('#tree-filter')).toBeVisible();
  await page.locator('#explorer-menu').click();
  await expect(page.locator('#explorer-actions .pane-menu-items')).toBeVisible();
  await expect(page.locator('#panel-body-explorer')).toBeVisible();
  await expect(page.getByRole('button', { name: /Move to .* sidebar/ })).toHaveCount(0);
});

test('outside clicks and Escape dismiss popups while inside controls remain usable', async ({ page }) => {
  const errors = await mock(page);
  await page.goto('/notes/research/ideas');
  const menu = page.locator('#explorer-actions .pane-menu');
  await page.locator('#explorer-menu').click();
  await expect(menu).toHaveAttribute('open', '');
  await page.locator('#open-search').click();
  await expect(menu).not.toHaveAttribute('open');
  await page.keyboard.press('Escape');
  await page.locator('#explorer-menu').click();
  await page.keyboard.press('Escape');
  await expect(menu).not.toHaveAttribute('open');
  await page.locator('.metadata-panel summary').click();
  await expect(page.locator('.metadata-panel')).toHaveAttribute('open', '');
  await page.locator('.metadata-panel dd').first().click();
  await expect(page.locator('.metadata-panel')).toHaveAttribute('open', '');
  await page.locator('#explorer-menu').click();
  await expect(page.locator('.metadata-panel')).not.toHaveAttribute('open');
  await page.getByRole('button', { name: 'New note', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await page.getByRole('textbox', { name: 'Note path' }).fill('research/new.md');
  await expect(dialog).toBeVisible();
  await page.mouse.click(10, 100);
  await expect(dialog).toBeHidden();
  await expect(page.locator('#panel-body-explorer')).toBeVisible();
  expect(errors).toEqual([]);
});

test('new tabs independently open Home without creating notes', async ({ page }) => {
  await mock(page);
  const writes: string[] = [];
  page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/api/note')) writes.push(request.url()); });
  await page.goto('/notes/research/ideas');
  await page.getByRole('button', { name: 'New tab', exact: true }).click();
  await expect(page).toHaveURL('/notes/index');
  await page.getByRole('button', { name: 'New tab', exact: true }).click();
  const tabs = page.getByRole('navigation', { name: 'Open notes' });
  await expect(tabs.getByRole('link', { name: 'Home', exact: true })).toHaveCount(2);
  const active = await page.locator('#tabs .tab.active').getAttribute('data-tab-id');
  await tabs.getByRole('button', { name: 'Close Home', exact: true }).first().click();
  await expect(tabs.getByRole('link', { name: 'Home', exact: true })).toHaveCount(1);
  await expect(page.locator('#tabs .tab.active')).toHaveAttribute('data-tab-id', active!);
  await page.reload();
  await expect(page.locator('#tabs .tab.active')).toHaveAttribute('data-tab-id', active!);
  await expect(page.getByRole('dialog')).toBeHidden();
  expect(writes).toEqual([]);
});

test('Shift-click recursively expands and collapses Explorer folders', async ({ page }) => {
  await mock(page);
  await page.route('**/api/tree', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ revision: 1, nodes: [
    { path: 'research', title: 'Research', directory: true, children: [
      { path: 'research/level', title: 'Level', directory: true, children: [
        { path: 'research/level/deeper', title: 'Deeper', directory: true, children: [{ path: 'research/level/deeper/note.md', title: 'Deep note', directory: false }] },
      ] },
    ] },
  ] }) }));
  await page.goto('/');
  const tree = page.getByRole('navigation', { name: 'Page tree' });
  await tree.getByRole('button', { name: 'Research', exact: true }).click({ modifiers: ['Shift'] });
  await expect(tree.getByRole('button', { name: 'Level', exact: true })).toHaveAttribute('aria-expanded', 'true');
  await expect(tree.getByRole('button', { name: 'Deeper', exact: true })).toHaveAttribute('aria-expanded', 'true');
  await expect(tree.getByRole('link', { name: 'Deep note', exact: true })).toBeVisible();
  await tree.getByRole('button', { name: 'Research', exact: true }).click({ modifiers: ['Shift'] });
  await expect(tree.getByRole('button', { name: 'Level', exact: true })).toHaveCount(0);
  await tree.getByRole('button', { name: 'Research', exact: true }).click();
  await expect(tree.getByRole('button', { name: 'Level', exact: true })).toHaveAttribute('aria-expanded', 'false');
});

test('theme toggle sits directly to the right of the search field', async ({ page }) => {
  await mock(page);
  await page.goto('/notes/research/ideas');
  const search = (await page.locator('.search-box').boundingBox())!;
  const theme = (await page.getByRole('button', { name: /Use .* theme/ }).boundingBox())!;
  expect(theme.x).toBeGreaterThanOrEqual(search.x + search.width);
  expect(theme.x - search.x - search.width).toBeLessThan(12);
});

test('search modal shows ranked metadata and excerpts beside the selected full page', async ({ page }) => {
  const errors = await mock(page);
  await page.route('**/api/search?*', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({
    mode: 'hybrid', available: true, results: [
      { path: 'research/related.md', title: 'Related thought', score: 1, metadata: { type: 'research', status: 'stable', tags: ['evidence'] }, modified: '2026-10-30T12:00:00Z',
        snippet: 'One two three four five six seven eight nine ten useful connection with context after the matching phrase and several more words trailing here.' },
      { path: 'research/ideas.md', title: 'Working with ideas', score: .8, metadata: { type: 'note' }, snippet: 'Another connection.' },
    ],
  }) }));
  await page.route('**/api/note?path=research%2Frelated.md', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({
    ...note('research/related.md', 'Related thought'),
    html: '<h1 id="note-title">Related thought</h1><p>A <strong>useful</strong> connection with <span class="math inline">x_i^2</span>.</p><table><tr><th>Kind</th><th>Value</th></tr><tr><td>Full page result</td><td>2</td></tr></table><p>Content beyond the search excerpt.</p>',
  }) }));
  await page.goto('/notes/research/ideas');
  await page.getByRole('button', { name: 'Search Shelf', exact: true }).click();
  const modal = page.getByRole('dialog', { name: 'Search Shelf' });
  const input = modal.getByRole('searchbox');
  await expect(input).toBeFocused();
  await input.fill('connection');
  const results = modal.locator('.search-result');
  await expect(results).toHaveCount(2);
  await expect(results.locator('strong')).toHaveText(['Related thought', 'Working with ideas']);
  await expect(results.first().locator('.search-result-meta')).toContainText('research');
  await expect(results.first().locator('.search-result-meta')).toContainText('stable');
  await expect(results.first().locator('.search-excerpt mark')).toHaveText('connection');
  await expect(results.first().locator('.search-excerpt')).toContainText('…');
  const preview = modal.getByRole('region', { name: 'Page preview' });
  await expect(preview.getByRole('heading', { name: 'Related thought' })).toBeVisible();
  await expect(preview.locator('.katex')).toHaveCount(1);
  await expect(preview.locator('table')).toContainText('Full page result');
  await expect(preview).toContainText('Content beyond the search excerpt.');
  await expect(preview.locator('mark')).toHaveText('connection');
  await expect(page.locator('#note-title')).toHaveCount(1);
  const left = (await results.first().boundingBox())!, right = (await preview.boundingBox())!;
  expect(left.x + left.width).toBeLessThanOrEqual(right.x);
  await results.nth(1).hover();
  await expect(preview.getByRole('heading', { name: 'Working with ideas', exact: true })).toBeVisible();
  await expect(page).toHaveURL('/notes/research/ideas');
  await input.press('ArrowUp');
  await expect(results.first()).toHaveClass(/selected/);
  await input.press('Enter');
  await expect(page).toHaveURL('/notes/research/related');
  await expect(modal).toBeHidden();
  expect(errors).toEqual([]);
});

test('search modal starts with suggestions and dismisses without changing the current page', async ({ page }) => {
  await mock(page);
  await page.goto('/notes/research/ideas');
  const launcher = page.getByRole('button', { name: 'Search Shelf', exact: true });
  await launcher.click();
  const modal = page.getByRole('dialog', { name: 'Search Shelf' });
  await expect(modal.getByRole('status')).toHaveText('Recent and suggested pages');
  const header = (await modal.locator('header').boundingBox())!;
  const panes = (await modal.locator('.search-panes').boundingBox())!;
  expect(panes.y).toBe(header.y + header.height);
  const searchIcon = (await modal.locator('header > svg').boundingBox())!;
  const closeIcon = (await modal.getByRole('button', { name: 'Close search' }).locator('svg').boundingBox())!;
  expect(searchIcon.x - header.x).toBe(header.x + header.width - closeIcon.x - closeIcon.width);
  await expect(modal.locator('.search-result').first()).toContainText('Working with ideas');
  await expect(modal.getByRole('heading', { name: 'Working with ideas', exact: true })).toBeVisible();
  await modal.getByRole('searchbox').click();
  await expect(modal).toBeVisible();
  await page.mouse.click(10, 10);
  await expect(modal).toBeHidden();
  await expect(launcher).toBeFocused();
  await page.keyboard.press('Control+k');
  await expect(modal).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(modal).toBeHidden();
  await expect(page).toHaveURL('/notes/research/ideas');
  await page.setViewportSize({ width: 390, height: 844 });
  await launcher.click();
  await expect(modal.getByRole('region', { name: 'Page preview' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('search clears previews for empty or failed queries and ignores delayed older previews', async ({ page }) => {
  const errors = await mock(page);
  let release: () => void = () => {};
  const delayed = new Promise<void>(resolve => { release = resolve; });
  let requested: () => void = () => {};
  const started = new Promise<void>(resolve => { requested = resolve; });
  await page.route('**/api/search?*', route => {
    const query = new URL(route.request().url()).searchParams.get('q');
    if (query === 'offline') return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ message: 'Unavailable' }) });
    const path = query === 'new' ? 'research/ideas.md' : 'research/related.md';
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ available: true, mode: 'hybrid',
      results: query === 'none' ? [] : [{ path, title: path.includes('ideas') ? 'Working with ideas' : 'Related thought', snippet: query, score: 1 }],
    }) });
  });
  await page.route('**/api/note?path=research%2Frelated.md', async route => {
    requested(); await delayed;
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(note('research/related.md', 'Stale preview')) });
  });
  await page.goto('/notes/research/ideas');
  await page.keyboard.press('Control+k');
  const modal = page.getByRole('dialog', { name: 'Search Shelf' });
  const input = modal.getByRole('searchbox');
  const preview = modal.getByRole('region', { name: 'Page preview' });
  await input.fill('old');
  await started;
  await input.fill('new');
  await expect(preview.getByRole('heading', { name: 'Working with ideas', exact: true })).toBeVisible();
  release();
  await input.fill('none');
  await expect(modal.locator('.search-results')).toContainText('No matching pages');
  await expect(preview.locator('article')).toHaveCount(0);
  await input.fill('offline');
  await expect(modal.locator('.search-results')).toContainText('Search failed');
  await expect(preview).not.toContainText('Stale preview');
  await page.keyboard.press('Escape');
  await expect(modal).toBeHidden();
  expect(errors).toEqual([]);
});

test('search suggestions refresh when the library finishes loading', async ({ page }) => {
  await mock(page);
  let release: () => void = () => {};
  const ready = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/tree', async route => {
    await ready;
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ revision: '1', nodes: [
      { path: 'research/ideas.md', title: 'Working with ideas', directory: false, type: 'note' },
    ] }) });
  });
  await page.goto('/notes/research/ideas');
  await page.getByRole('button', { name: 'Search Shelf', exact: true }).click();
  const modal = page.getByRole('dialog', { name: 'Search Shelf' });
  await expect(modal.locator('.search-result')).toHaveCount(0);
  release();
  await expect(modal.locator('.search-result')).toHaveCount(1);
  await expect(modal.getByRole('heading', { name: 'Working with ideas', exact: true })).toBeVisible();
});

test('folder overviews replace duplicate entries and use canonical breadcrumbs', async ({ page }) => {
  await mock(page);
  const overview = 'equipment/gps/overview.md';
  await page.route('**/api/tree', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ revision: '1', nodes: [
    { path: 'equipment', title: 'Equipment', directory: true, children: [
      { path: 'equipment/index.md', title: 'Equipment', directory: false },
      { path: 'equipment/gps', title: 'Gps', directory: true, children: [
        { path: 'equipment/gps/index.md', title: 'Gps', directory: false },
        { path: overview, title: 'GPS', directory: false },
        { path: 'equipment/gps/updates.md', title: 'GPS updates', directory: false },
      ] },
    ] },
  ] }) }));
  await page.route('**/api/note?*', route => {
    const path = new URL(route.request().url()).searchParams.get('path')!;
    const title = path === overview ? 'GPS' : path.endsWith('updates.md') ? 'GPS updates' : 'Equipment';
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(note(path, title)) });
  });
  await page.goto('/notes/equipment/gps/index');
  await expect(page).toHaveURL('/notes/equipment/gps/overview');
  const tree = page.getByRole('navigation', { name: 'Page tree' });
  await expect(tree.getByRole('link', { name: 'GPS', exact: true })).toHaveCount(1);
  await expect(tree.getByRole('link', { name: 'GPS', exact: true })).toHaveAttribute('href', '/notes/equipment/gps/overview');
  await expect(tree.getByRole('link', { name: 'GPS', exact: true })).toHaveAttribute('aria-current', 'page');
  const crumbs = page.getByRole('navigation', { name: 'Breadcrumbs' });
  await expect(crumbs).toHaveText('HomeEquipmentGPS');
  await expect(page.locator('.view-mode-menu summary')).toHaveText('Preview');
  await tree.getByRole('link', { name: 'GPS updates', exact: true }).click();
  await expect(crumbs).toHaveText('HomeEquipmentGPSGPS updates');
  await crumbs.getByRole('link', { name: 'GPS', exact: true }).click();
  await expect(crumbs).toHaveText('HomeEquipmentGPS');
  await page.getByRole('button', { name: 'Filter explorer' }).click();
  await page.getByRole('searchbox', { name: 'Filter files' }).fill('GPS');
  await expect(tree.getByRole('link', { name: 'GPS', exact: true })).toHaveCount(1);
  await expect(tree.locator('.tree-note[href$="overview"]')).toHaveCount(0);
  await page.reload();
  await expect(crumbs).toHaveText('HomeEquipmentGPS');
});

test('task checkboxes survive reading, editing preview and search sanitization', async ({ page }) => {
  const errors = await mock(page);
  const html = '<h1>Working with ideas</h1><ul class="contains-task-list"><li class="task-list-item"><input class="task-list-item-checkbox" disabled type="checkbox"> Pending task</li><li class="task-list-item"><input class="task-list-item-checkbox" checked disabled type="checkbox"> Done task<ul><li class="task-list-item"><input class="task-list-item-checkbox" checked disabled type="checkbox"> Nested task</li></ul></li><li>Ordinary bullet</li></ul><input type="text" value="blocked"><input type="checkbox"><li class="task-list-item"><input class="task-list-item-checkbox" type="checkbox"> No interactive fields</li>';
  await page.route('**/api/note?*', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...note('research/ideas.md'), html }) }));
  await page.route('**/api/preview', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ html, toc: [] }) }));
  await page.goto('/notes/research/ideas');
  const verify = async (selector: string) => {
    const body = page.locator(selector);
    const boxes = body.getByRole('checkbox');
    await expect(boxes).toHaveCount(3);
    for (const box of await boxes.all()) await expect(box).toBeDisabled();
    await expect(boxes.nth(0)).not.toBeChecked();
    await expect(boxes.nth(1)).toBeChecked();
    await expect(boxes.nth(2)).toBeChecked();
    await expect(body.locator('input:not(.task-list-item-checkbox)')).toHaveCount(0);
    await expect(body).not.toContainText('<input');
    await expect(body.locator('.task-list-item').first()).toHaveCSS('list-style-type', 'none');
    await expect(body).toContainText('Ordinary bullet');
  };
  await verify('#article');
  await viewMode(page, 'Source');
  await viewMode(page, 'Preview');
  await verify('#article');
  await page.keyboard.press('Control+k');
  await verify('.search-page');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 390, height: 844 });
  await verify('#article');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  expect(errors).toEqual([]);
});

test('mode dropdown shares controls and rich editing preserves metadata and opaque Markdown', async ({ page }) => {
  const errors = await mock(page);
  const content = '---\ntitle: Working with ideas\ntype: reference\ncustom: keep-me\n---\n\n# Working with ideas\n\nEditable paragraph.\n\n- [ ] Existing task.\n\nAn equation $x_i^2$ and [[research/related|linked note]].\n\n> [!DEFINITION] Gradient\n>\n> Preserve this plain-text callout.\n\n> [!ALGORITHM] Descent\n>\n> 1. Compute the gradient.\n> 2. Update the parameters.\n\n> [!PROOF] Taylor expansion\n>\n> First paragraph.\n>\n> Second paragraph.\n\n[^ref]: Original citation.\n';
  await page.route('**/api/note?path=research%2Fideas.md', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...note('research/ideas.md'), content }) }));
  await page.goto('/notes/research/ideas');
  await viewMode(page, 'Edit');
  const rich = page.getByRole('textbox', { name: 'Rich text editor', exact: true });
  await expect(rich).toBeVisible();
  await expect(page.getByRole('toolbar', { name: 'Markdown formatting' })).toBeVisible();
  await expect(rich.locator('.preserved-markdown')).toHaveCount(5);
  await expect(rich.getByRole('checkbox')).toHaveCount(1);
  await expect(rich.getByRole('checkbox')).toBeEnabled();
  await expect(rich.locator('li').first()).toHaveCSS('display', 'flex');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('kb:drafts') || '{}'))).toEqual({});
  await viewMode(page, 'Source');
  await expect(page.getByRole('textbox', { name: 'Markdown source' })).toHaveText(content.replace(/\n/g, ''));
  await viewMode(page, 'Edit');
  await rich.locator('p').filter({ hasText: 'Editable paragraph.' }).click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+End');
  await page.getByRole('button', { name: 'Bold', exact: true }).click();
  await expect(rich.locator('strong')).toHaveText('Editable paragraph.');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(rich.locator('strong')).toHaveCount(0);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(rich.locator('strong')).toHaveCount(1);
  await viewMode(page, 'Source');
  const draft = await page.evaluate(() => JSON.parse(localStorage.getItem('kb:drafts')!)['research/ideas.md'].content);
  expect(draft).toContain('custom: keep-me\n---\n');
  expect(draft).toContain('**Editable paragraph.**');
  expect(draft).toContain('An equation $x_i^2$ and [[research/related|linked note]].');
  expect(draft).toContain('[^ref]: Original citation.');
  expect(draft).toContain('> [!DEFINITION] Gradient\n>\n> Preserve this plain-text callout.');
  expect(draft).toContain('> [!ALGORITHM] Descent\n>\n> 1. Compute the gradient.\n> 2. Update the parameters.');
  expect(draft).toContain('> [!PROOF] Taylor expansion\n>\n> First paragraph.\n>\n> Second paragraph.');
  await viewMode(page, 'Preview');
  await expect(page.locator('.view-mode-menu summary')).toHaveText('Preview');
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Markdown source' })).toContainText('**Editable paragraph.**');
  await viewMode(page, 'Edit');
  await expect(rich).toBeVisible();
  const saved = page.waitForRequest(request => request.url().endsWith('/api/note') && request.method() === 'POST');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  expect((await saved).postDataJSON()).toMatchObject({ checksum: 'original', content: draft });
  await expect(page.locator('.view-mode-menu summary')).toHaveText('Preview');
  expect(errors).toEqual([]);
});

test('rich text toolbar edits task lists and tables and wraps on mobile', async ({ page }) => {
  const errors = await mock(page);
  await page.goto('/notes/research/ideas');
  await viewMode(page, 'Edit');
  const rich = page.getByRole('textbox', { name: 'Rich text editor' });
  await rich.locator('p').click();
  await page.getByRole('button', { name: 'Task list', exact: true }).click();
  await expect(rich.locator('input[type=checkbox]')).toHaveCount(1);
  await rich.locator('input[type=checkbox]').check();
  await viewMode(page, 'Source');
  await expect(page.getByRole('textbox', { name: 'Markdown source' })).toContainText('[x] A working note.');
  await viewMode(page, 'Edit');
  await rich.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.getByLabel('Insert table', { exact: true }).click();
  await page.getByRole('button', { name: 'Insert 2×2 table', exact: true }).click();
  await expect(rich.locator('table')).toHaveCount(1);
  await rich.locator('th').first().click();
  await page.getByRole('button', { name: 'Align column right', exact: true }).click();
  await expect(rich.locator('th').first()).toHaveCSS('text-align', 'right');
  await expect(rich.locator('td').first()).toHaveCSS('text-align', 'right');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('toolbar')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await viewMode(page, 'Source');
  await expect(page.getByRole('textbox', { name: 'Markdown source' })).toContainText('---:');
  expect(errors).toEqual([]);
});

test('editing actions stay in their own row and Cancel discards only the active draft', async ({ page }) => {
  const errors = await mock(page);
  let writes = 0;
  page.on('request', request => { if (request.url().endsWith('/api/note') && request.method() === 'POST') writes++; });
  await page.goto('/notes/research/ideas');
  await expect(page.locator('#editor-toolbar')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Validate', exact: true })).toHaveCount(0);
  await edit(page, 'Discard this edit');
  const row = page.locator('#editor-toolbar');
  await expect(row.locator('.editor-actions button')).toHaveText(['Cancel', 'Validate', 'Save']);
  await expect(page.locator('.page-toolbar .save-action, .page-toolbar .validate-action')).toHaveCount(0);
  await expect(page.locator('#editor')).toHaveCSS('border-top-width', '0px');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.locator('.view-mode-menu summary')).toHaveText('Preview');
  await expect(row).toHaveCount(0);
  await expect(page.locator('#article')).toContainText('Knowledge grows');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('kb:drafts') || '{}'))).toEqual({});
  await viewMode(page, 'Edit');
  const rich = page.getByRole('textbox', { name: 'Rich text editor' });
  await expect(rich).toHaveCSS('padding', '0px');
  await rich.locator('p').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Cancel me.');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.locator('#article')).not.toContainText('Cancel me.');
  await page.locator('#explorer-menu').click();
  await page.getByRole('button', { name: 'New note', exact: true }).click();
  await page.getByLabel('Note path', { exact: true }).fill('research/cancelled.md');
  await page.getByRole('button', { name: 'Create draft', exact: true }).click();
  await expect(row).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page).toHaveURL('/notes/research/ideas');
  expect(writes).toBe(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('kb:drafts') || '{}'))).toEqual({});
  await page.setViewportSize({ width: 390, height: 844 });
  await viewMode(page, 'Edit');
  await expect(rich).toBeVisible();
  const save = (await row.getByRole('button', { name: 'Save', exact: true }).boundingBox())!;
  const toolbar = (await row.boundingBox())!;
  expect(Math.abs(save.x + save.width - toolbar.x - toolbar.width)).toBeLessThan(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  expect(errors).toEqual([]);
});

test('sidebar shortcuts and reading width persist without taking over editor shortcuts', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  const errors = await mock(page);
  await page.goto('/notes/research/ideas');
  await expect(page.locator('.page-header h1')).toBeVisible();
  await page.keyboard.press('Control+b');
  await expect(page.locator('#sidebar')).toBeHidden();
  await page.keyboard.press('Control+i');
  await expect(page.locator('#page-rail')).toBeHidden();
  const width = page.getByRole('button', { name: 'Limit content width', exact: true });
  await width.click();
  await expect(width).toHaveAttribute('aria-pressed', 'true');
  const column = (await page.locator('.reading-column').boundingBox())!;
  expect(column.width).toBe(800);
  expect(Math.abs(column.x + column.width / 2 - 800)).toBeLessThan(1);
  await page.reload();
  await expect(width).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#sidebar')).toBeHidden();
  await expect(page.locator('#page-rail')).toBeHidden();
  await width.click();
  expect((await page.locator('.reading-column').boundingBox())!.width).toBeGreaterThan(1400);
  await page.keyboard.press('Meta+b');
  await expect(page.locator('#sidebar')).toBeVisible();
  await page.keyboard.press('Meta+i');
  await expect(page.locator('#page-rail')).toBeVisible();
  await viewMode(page, 'Edit');
  const rich = page.getByRole('textbox', { name: 'Rich text editor' });
  await rich.focus();
  await rich.press('ControlOrMeta+End');
  // Chromium can deliver selectionchange after the End keyup. Wait for the editor's caret.
  await expect.poll(() => rich.evaluate(element => {
    const { state } = (element as HTMLElement & { editor: Editor }).editor;
    return state.selection.empty && state.selection.to === state.doc.content.size - 1;
  })).toBe(true);
  await page.keyboard.press('ControlOrMeta+b');
  await page.keyboard.press('ControlOrMeta+i');
  await expect(page.getByRole('button', { name: 'Bold', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Italic', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#sidebar')).toBeVisible();
  await expect(page.locator('#page-rail')).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.getByRole('searchbox', { name: 'Search Shelf' }).press('Control+b');
  await page.keyboard.press('Escape');
  await expect(page.locator('#sidebar')).toBeVisible();
  await width.click();
  await page.setViewportSize({ width: 390, height: 844 });
  const more = page.getByLabel('More actions', { exact: true });
  await expect(more).toBeVisible();
  await more.focus();
  await expect(more).toBeFocused();
  await page.keyboard.press('Control+b');
  await expect(page.locator('#sidebar')).toBeVisible();
  await page.keyboard.press('Control+i');
  await expect(page.locator('#sidebar')).toBeHidden();
  await expect(page.locator('#page-rail')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  expect(errors).toEqual([]);
});

test('pages retain their reading position and disclosures across tabs, history and reload', async ({ page }) => {
  const errors = await mock(page);
  const html = '<h1 id="note-title">Working with ideas</h1>'
    + '<details><summary>More detail</summary><p>' + 'Detail '.repeat(60) + '</p></details>'
    + Array.from({ length: 80 }, (_, i) => `<h2 id="section-${i}">Section ${i}</h2><p>${'Long reading paragraph. '.repeat(15)}</p>`).join('');
  await page.route('**/api/note?*', route => {
    const path = new URL(route.request().url()).searchParams.get('path')!;
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...note(path, path.includes('related') ? 'Related thought' : 'Working with ideas'), html }) });
  });
  await page.goto('/notes/research/ideas');
  await page.locator('#article details summary').click();
  const scroll = async (top: number) => {
    await page.locator('#main').dispatchEvent('wheel');
    await page.locator('#main').evaluate((node, top) => { node.scrollTop = top; }, top);
    await expect.poll(() => page.locator('#main').evaluate(node => Math.round(node.scrollTop))).toBe(top);
  };
  await scroll(1600);
  await openRelatedTab(page);
  await expect(page.locator('.page-header h1')).toHaveText('Related thought');
  await expect(page.locator('#main')).toHaveJSProperty('scrollTop', 0);
  await scroll(700);
  await page.locator('#tabs').getByRole('link', { name: 'Working with ideas' }).click();
  await expect(page.locator('#main')).toHaveJSProperty('scrollTop', 1600);
  await expect(page.locator('#article details')).toHaveAttribute('open', '');
  await page.getByRole('button', { name: /Use .* theme/ }).click();
  await expect(page.locator('#main')).toHaveJSProperty('scrollTop', 1600);
  await page.reload();
  await expect(page.locator('#main')).toHaveJSProperty('scrollTop', 1600);
  await expect(page.locator('#article details')).toHaveAttribute('open', '');
  await page.locator('#tabs').getByRole('link', { name: 'Related thought' }).click();
  await expect(page.locator('#main')).toHaveJSProperty('scrollTop', 700);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.locator('#main')).toHaveJSProperty('scrollTop', 1600);
  expect(errors).toEqual([]);
});

test('restoration waits for late content but explicit heading links take priority', async ({ page }) => {
  await mock(page);
  const html = '<h1 id="note-title">Working with ideas</h1><div id="late-block" style="height:0"></div>'
    + Array.from({ length: 80 }, (_, i) => `<h2 id="section-${i}">Section ${i}</h2><p>${'Reading text. '.repeat(30)}</p>`).join('');
  await page.route('**/api/note?*', route => {
    const path = new URL(route.request().url()).searchParams.get('path')!;
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...note(path, path.includes('related') ? 'Related thought' : 'Working with ideas'), html }) });
  });
  await page.goto('/notes/research/ideas');
  await expect(page.locator('#article > h2')).toHaveCount(80);
  await page.locator('#main').dispatchEvent('wheel');
  await page.locator('#main').evaluate(node => { node.scrollTop = 1700; });
  await page.getByRole('navigation', { name: 'Page tree' }).getByRole('link', { name: 'Related thought' }).click();
  await expect(page.locator('.page-header h1')).toHaveText('Related thought');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.locator('#main')).toHaveJSProperty('scrollTop', 1700);
  const anchor = await page.locator('#article > *').evaluateAll(nodes => {
    const top = document.querySelector('#main')!.getBoundingClientRect().top;
    const index = nodes.findIndex(node => node.getBoundingClientRect().bottom > top);
    return { index, offset: nodes[index].getBoundingClientRect().top - top };
  });
  await page.locator('#late-block').evaluate(node => { node.style.height = '300px'; });
  await expect.poll(() => page.locator('#article > *').nth(anchor.index).evaluate(node => Math.round(node.getBoundingClientRect().top - document.querySelector('#main')!.getBoundingClientRect().top))).toBe(Math.round(anchor.offset));
  expect(await page.locator('#main').evaluate(node => node.scrollTop)).toBeGreaterThan(1900);
  await page.goto('/notes/research/ideas#section-30');
  await expect.poll(() => page.locator('#section-30').evaluate(node => Math.round(node.getBoundingClientRect().top - document.querySelector('#main')!.getBoundingClientRect().top))).toBe(12);
});

test('Preview and Source retain separate positions when switching modes', async ({ page }) => {
  await mock(page);
  const content = '# Working with ideas\n\n' + Array.from({ length: 150 }, (_, i) => `Paragraph ${i}: ${'source text '.repeat(12)}\n`).join('\n');
  const html = '<h1>Working with ideas</h1>' + Array.from({ length: 150 }, (_, i) => `<p id="paragraph-${i}">${'reading text '.repeat(16)}</p>`).join('');
  await page.route('**/api/note?*', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...note('research/ideas.md'), content, html }) }));
  await page.goto('/notes/research/ideas');
  await expect(page.locator('#article > p')).toHaveCount(150);
  await page.locator('#main').dispatchEvent('wheel');
  await page.locator('#main').evaluate(node => { node.scrollTop = 1200; });
  await page.getByLabel('View mode', { exact: true }).dispatchEvent('click');
  await page.getByRole('menuitemradio', { name: 'Source', exact: true }).dispatchEvent('click');
  await expect(page.getByRole('textbox', { name: 'Markdown source' })).toBeVisible();
  await page.locator('#main').dispatchEvent('wheel');
  await page.locator('#main').evaluate(node => { node.scrollTop = 650; });
  await page.getByLabel('View mode', { exact: true }).dispatchEvent('click');
  await page.getByRole('menuitemradio', { name: 'Preview', exact: true }).dispatchEvent('click');
  await expect(page.locator('#main')).toHaveJSProperty('scrollTop', 1200);
  await page.getByLabel('View mode', { exact: true }).dispatchEvent('click');
  await page.getByRole('menuitemradio', { name: 'Source', exact: true }).dispatchEvent('click');
  await expect(page.locator('#main')).toHaveJSProperty('scrollTop', 650);
});

test('sidebar panels fill the rail, scroll independently and retain resized heights', async ({ page }) => {
  await mock(page);
  await page.setViewportSize({ width: 1440, height: 800 });
  const path = 'research/ideas.md';
  const toc = Array.from({ length: 70 }, (_, i) => ({ id: 'item-' + i, title: 'Topic ' + i, level: 2 }));
  await page.route('**/api/note?path=research%2Fideas.md', route => route.fulfill({
    json: { ...note(path), toc, backlinks: toc.map(h => ({path, title:h.title})) },
  }));
  await page.goto('/notes/research/ideas');
  const body = page.locator('#panel-body-toc'), lower = page.locator('#panel-body-backlinks');
  await expect(body.locator('a')).toHaveCount(toc.length);
  const header = page.locator('[data-panel="toc"] .panel-header');
  const stack = page.locator('#right-panels');
  const remaining = () => stack.evaluate(el => el.getBoundingClientRect().bottom -
    el.querySelector('.sidebar-panel:last-of-type')!.getBoundingClientRect().bottom);
  expect(Math.abs(await remaining())).toBeLessThan(2);
  const pos = (await header.boundingBox())!.y;
  const a = (await body.boundingBox())!.height, b = (await lower.boundingBox())!.height;
  const firstInset = await body.evaluate(el => el.querySelector('a')!.getBoundingClientRect().top - el.getBoundingClientRect().top);
  expect(firstInset).toBeGreaterThan(0);
  await body.hover();
  await page.mouse.wheel(0,200);
  await expect.poll(() => body.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  expect((await header.boundingBox())!.y).toBe(pos);
  expect(await lower.evaluate(el => el.scrollTop)).toBe(0);
  expect(await stack.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
  const divider = page.getByRole('separator', {name:'Resize TOC and Backlinks',exact:true});
  const handle = (await divider.boundingBox())!;
  await mouseDrag(page, handle.x + handle.width / 2, handle.y + handle.height / 2, 0, 60);
  expect((await body.boundingBox())!.height-a).toBeCloseTo(60,0);
  expect(b-(await lower.boundingBox())!.height).toBeCloseTo(60,0);
  await page.reload(); await expect(body.locator('a')).toHaveCount(toc.length);
  expect((await body.boundingBox())!.height-a).toBeCloseTo(60,0);
  await header.click();
  await expect(body).toBeHidden();
  await expect(divider).toHaveCount(0);
  expect((await lower.boundingBox())!.height).toBeGreaterThan(b);
  await header.click();
  expect((await body.boundingBox())!.height-a).toBeCloseTo(60,0);
});
