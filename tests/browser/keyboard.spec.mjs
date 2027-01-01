// Keyboard-only journeys: after the page has loaded, every step below is
// reached with Tab/Shift+Tab and activated with Enter, Space or Escape.
import { readFile } from 'node:fs/promises';
import { test, expect, openPYQ, paperEntry, tabTo, expectVisibleFocus } from './fixtures.mjs';

const focused = page => page.evaluate(() => document.activeElement?.outerHTML.slice(0, 160));

test('skip link and main navigation work from the keyboard', async ({page, origin, pageErrors}) => {
  await page.goto(`${origin}/`);
  await expect(page.getByRole('heading', {level: 1})).toBeVisible();
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', {name: 'Skip to content'});
  await expect(skip).toBeFocused();
  await expectVisibleFocus(page);
  await page.keyboard.press('Enter');
  await expect(page.locator('#main')).toBeFocused();
  await tabTo(page, page.getByRole('navigation', {name: 'Main navigation'}).getByRole('link', {name: /PYQ practice/}), {reverse: true});
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', {level: 1, name: 'The PYQ workspace.'})).toBeVisible({timeout: 45_000});
  expect(pageErrors).toEqual([]);
});

test('PYQ setup, answering, flagging, submit confirmation and review by keyboard', async ({page, origin, pageErrors}) => {
  await openPYQ(page, origin);
  // Repeated action labels must identify the item before it is opened.
  for (const selector of ['.pyq-paper-card .pyq-paper-entry', '.pyq-exam-day', '.pyq-bank-list article']) {
    const entries = page.locator(selector).filter({has: page.getByRole('button')});
    expect(await entries.count()).toBeGreaterThan(1);
    for (const entry of await entries.all()) {
      const source = entry.locator('.pyq-caption');
      const description = [...await source.allTextContents(), await entry.locator('h3').textContent()].join(' ');
      await expect(entry.getByRole('button')).toHaveAccessibleDescription(description);
    }
  }

  // Setup: filters are native selects; typing selects an option without a pointer.
  await tabTo(page, page.getByRole('combobox', {name: 'Subject'}));
  await page.keyboard.type('Chem');
  await expect(page.getByRole('combobox', {name: 'Subject'})).toHaveValue('chemistry');
  await expect(page.getByRole('combobox', {name: 'Subject'})).toBeFocused();
  await expect(page.locator('.pyq-bank-list article').first()).toContainText('Chemistry');
  const matchCount = page.locator('.pyq-hub-grid .pyq-pill').first();
  const subjectMatches = await matchCount.innerText();
  await expect(page.getByRole('combobox', {name: 'Subject'})).toHaveAccessibleDescription(subjectMatches);
  const chapter = page.getByRole('combobox', {name: 'Chapter'});
  await tabTo(page, chapter);
  await expect(matchCount).toHaveAttribute('role', 'status');
  await page.keyboard.type('Mole');
  await expect(chapter).toBeFocused();
  await expect(chapter).toHaveValue('chem-mole');
  await expect(matchCount).not.toHaveText(subjectMatches);
  await expect(chapter).toHaveAccessibleDescription(await matchCount.innerText());

  // A complete paper: instructions, then begin.
  await tabTo(page, paperEntry(page, 2023, 1).getByRole('button', {name: 'Read instructions →'}));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', {level: 1, name: '2023 · JEE Advanced Paper 1'})).toBeVisible();
  await expect(page.locator('.pyq-page h1')).toBeFocused();
  await tabTo(page, page.getByRole('button', {name: 'Begin full paper →'}));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', {level: 1, name: '2023 · Paper 1'})).toBeVisible();
  await expect(page.locator('.pyq-question-meta')).toContainText('1 / 51');
  const questionHeading = page.locator('.pyq-question-meta').and(page.getByRole('heading', {level: 2}));
  await expect(questionHeading).toHaveAttribute('tabindex', '-1');
  await expect(questionHeading).toBeFocused();
  await expect(questionHeading).toHaveAccessibleName(/Mathematics/);
  await expect(questionHeading).toHaveAccessibleDescription(/correct.*incorrect.*blank/);

  // The confirmation is inline. Tab past it to answer and verify both the
  // visible count and the description read when returning to the submit button.
  const finish = page.getByRole('button', {name: 'Submit & see report'});
  const cancel = page.getByRole('button', {name: 'Keep working'});
  const submit = page.getByRole('button', {name: 'Submit attempt →'});
  await tabTo(page, submit);
  await page.keyboard.press('Enter');
  await expect(finish).toHaveAccessibleDescription(/0 answered.*51 unanswered/);
  const choice = page.locator('[data-pyq-choice]').first();
  if (await choice.count()) {
    await tabTo(page, choice);
    await page.keyboard.press('Space');
    await expect(choice).toBeChecked();
  } else {
    await tabTo(page, page.getByLabel('Your numerical answer'));
    await page.keyboard.type('2');
  }
  await expect(page.locator('.pyq-palette button').first()).toHaveAttribute('aria-label', /, answered/);
  await expect(page.locator('.pyq-submit-confirm p')).toHaveText(/1 answered.*50 unanswered/);
  await expect(finish).toHaveAccessibleDescription(/1 answered.*50 unanswered/);
  await tabTo(page, cancel, {reverse: true});
  await page.keyboard.press('Enter');

  await tabTo(page, page.getByRole('button', {name: '☆ Flag for review'}), {reverse: true});
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', {name: '★ Unflag'})).toBeVisible();
  await expect(page.getByRole('button', {name: '★ Unflag'})).toBeFocused();
  await expect(page.locator('.pyq-palette button').first()).toHaveAttribute('aria-label', /flagged for review/);

  await tabTo(page, page.getByRole('button', {name: 'Save & next →'}), {reverse: true});
  await page.keyboard.press('Enter');
  await expect(page.locator('.pyq-question-meta')).toContainText('2 / 51');
  await expect(questionHeading).toBeFocused();

  await tabTo(page, page.locator('.pyq-palette button').nth(4));
  await page.keyboard.press('Enter');
  await expect(page.locator('.pyq-question-meta')).toContainText('5 / 51');
  await expect(questionHeading).toBeFocused();
  await expect(page.locator('.pyq-palette button').nth(4)).toHaveAttribute('aria-current', 'true');
  // Q8 is numerical. Editing and erasing it must update the same pending
  // confirmation without rerendering the input or dropping keyboard focus.
  await tabTo(page, page.locator('.pyq-palette button').nth(7));
  await page.keyboard.press('Enter');
  await tabTo(page, submit);
  await page.keyboard.press('Enter');
  const numeric = page.getByLabel('Your numerical answer');
  await tabTo(page, numeric);
  await page.keyboard.type('7');
  await expect(finish).toHaveAccessibleDescription(/2 answered.*49 unanswered.*1 flagged/);
  await expect(numeric).toBeFocused();
  await page.keyboard.press('Backspace');
  await expect(finish).toHaveAccessibleDescription(/1 answered.*50 unanswered.*1 flagged/);
  await expect(numeric).toBeFocused();
  await tabTo(page, cancel, {reverse: true});
  await page.keyboard.press('Enter');
  const physics = page.getByRole('navigation', {name: 'Jump to subject'}).getByRole('button', {name: 'Physics'});
  await tabTo(page, physics, {reverse: true});
  await page.keyboard.press('Enter');
  await expect(questionHeading).toBeFocused();
  await expect(questionHeading).toHaveAccessibleName(/Physics/);
  await expect(questionHeading).toHaveAccessibleDescription(/correct.*incorrect.*blank/);

  // Submission confirmation moves focus into the confirmation and can be dismissed.
  await tabTo(page, page.getByRole('button', {name: 'Submit attempt →'}));
  await page.keyboard.press('Enter');
  const confirmRegion = page.getByRole('region', {name: 'Confirm submission'});
  await expect(confirmRegion).toBeVisible();
  await expect(page.getByRole('button', {name: 'Submit & see report'}), await focused(page)).toBeFocused();
  await expect(page.getByRole('button', {name: 'Submit & see report'})).toHaveAccessibleDescription(/1 answered.*50 unanswered.*1 flagged.*Submission ends the attempt/);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', {name: 'Keep working'})).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(confirmRegion).toHaveCount(0);
  await expect(page.getByRole('button', {name: 'Submit attempt →'})).toBeFocused();

  await tabTo(page, page.getByRole('button', {name: 'Submit attempt →'}), {reverse: true});
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', {name: 'Submit & see report'})).toBeFocused();
  await page.keyboard.press('Enter');

  // Finished report and review.
  await expect(page.getByText('YOUR COMPLETED PYQ ATTEMPT')).toBeVisible();
  await expect(page.getByRole('heading', {level: 1, name: '2023 · Paper 1'})).toBeVisible();
  await expect(page.locator('.pyq-page h1')).toBeFocused();
  await expect(page.locator('.pyq-page h1')).toHaveAccessibleDescription(
    'Marks earned 1 out of 180. Physics 0 out of 60. Chemistry 0 out of 60. Mathematics 1 out of 60.'
  );
  const flagged = page.getByRole('group', {name: 'Filter review questions'}).getByRole('button', {name: /Flagged/});
  await tabTo(page, flagged);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('group', {name: 'Filter review questions'}).getByRole('button', {name: /Flagged/})).toHaveAttribute('aria-pressed', 'true');
  await expect(flagged).toBeFocused();
  await expect(page.locator('.pyq-review')).toHaveCount(1);
  await tabTo(page, page.locator('.pyq-review summary').first());
  await page.keyboard.press('Enter');
  await expect(page.locator('.pyq-review').first()).toHaveAttribute('open', '');
  await expect(page.locator('.pyq-review').first().getByRole('heading', {name: 'Worked solution'})).toBeVisible();
  expect(pageErrors).toEqual([]);
});

test('original-practice submit dialog traps focus, closes with Escape and restores focus', async ({page, origin, pageErrors}) => {
  await page.goto(`${origin}/#tests`);
  await expect(page.getByRole('heading', {level: 1, name: 'Your test centre'})).toBeVisible();
  await tabTo(page, page.getByRole('button', {name: 'Start set →'}).first());
  await page.keyboard.press('Enter');
  await expect(page.locator('#finish-session')).toBeVisible();
  await tabTo(page, page.locator('#finish-session'));
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', {name: 'Ready to review your work?'});
  await expect(dialog).toBeVisible();
  // Modal: focus starts inside, and Tab never reaches the inert page behind it
  // (native dialogs may pass focus to browser UI, reported as <body>).
  expect(await dialog.evaluate(node => node.contains(document.activeElement))).toBe(true);
  const reached = new Set();
  for (let i = 0; i < 6; i++) {
    const where = await dialog.evaluate(node => node.contains(document.activeElement) ? document.activeElement.id || document.activeElement.tagName : document.activeElement === document.body || !document.activeElement ? 'browser' : 'OUTSIDE:' + document.activeElement.outerHTML.slice(0, 80));
    expect(where).not.toMatch(/^OUTSIDE/);
    reached.add(where);
    await page.keyboard.press('Tab');
  }
  expect([...reached]).toEqual(expect.arrayContaining(['continue-session', 'confirm-submit']));
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.locator('#finish-session')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  await tabTo(page, page.locator('#confirm-submit'));
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(page.locator('#main')).toContainText(/analys|score|Session/i);
  expect(pageErrors).toEqual([]);
});

test('PYQ backup export and restore are keyboard operable', async ({page, origin, browser, server, pageErrors}, testInfo) => {
  await openPYQ(page, origin);
  // Create a saved report quickly with the pointer; the backup steps are keyboard-only.
  await page.getByRole('combobox', {name: 'Questions'}).selectOption('1');
  await page.getByRole('button', {name: 'Review set & start →'}).click();
  await page.getByRole('button', {name: 'Begin PYQ practice →'}).click();
  await page.getByRole('button', {name: 'Submit attempt →'}).click();
  await page.getByRole('button', {name: 'Submit & see report'}).click();
  await page.getByRole('button', {name: '← Bank & history'}).click();
  await expect(page.locator('.pyq-page h1')).toBeFocused();
  await expect(page.locator('.pyq-history [data-pyq-action="history"]')).toHaveCount(1);

  await tabTo(page, page.getByRole('button', {name: 'Export backup ↓'}));
  const downloadPromise = page.waitForEvent('download');
  await page.keyboard.press('Enter');
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('vedaris-pyq-backup.json');
  const backupPath = testInfo.outputPath('vedaris-pyq-backup.json');
  await download.saveAs(backupPath);
  expect(JSON.parse(await readFile(backupPath, 'utf8')).history).toHaveLength(1);

  // Restore into a separate, empty browser profile on the same origin.
  const other = await browser.newContext();
  const fresh = await other.newPage();
  await openPYQ(fresh, origin);
  await expect(fresh.locator('.pyq-history [data-pyq-action="history"]')).toHaveCount(0);
  const restore = fresh.getByLabel('Restore backup ↑');
  await tabTo(fresh, restore);
  const chooserPromise = fresh.waitForEvent('filechooser');
  await fresh.keyboard.press('Space');
  const chooser = await chooserPromise;
  await chooser.setFiles(backupPath);
  await expect(fresh.getByText('PYQ backup restored. Scores are recalculated from the reviewed answer keys.')).toBeVisible();
  await expect(fresh.locator('[data-pyq-notice]')).toBeFocused();
  await expect(fresh.locator('.pyq-history [data-pyq-action="history"]')).toHaveCount(1);

  // The same file must still trigger a new prompt after the first cancellation.
  const prompts = [];
  fresh.on('dialog', async dialog => {
    prompts.push(dialog.message());
    await dialog.dismiss();
  });
  for (const expected of [1, 2]) {
    await tabTo(fresh, restore);
    const again = fresh.waitForEvent('filechooser');
    await fresh.keyboard.press('Space');
    await (await again).setFiles(backupPath);
    await expect.poll(() => prompts.length).toBe(expected);
    expect(prompts.at(-1)).toMatch(/Replace .*PYQ attempt and saved reports/);
    await expect(fresh.locator('.pyq-history [data-pyq-action="history"]')).toHaveCount(1);
  }
  await other.close();
  expect(pageErrors).toEqual([]);
});

test('original-practice progress restore control is keyboard reachable', async ({page, origin}) => {
  await page.goto(`${origin}/#progress`);
  await expect(page.getByRole('button', {name: 'Export progress ↓'})).toBeVisible();
  const restore = page.getByLabel('Restore progress ↑');
  await tabTo(page, restore);
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Space');
  expect((await chooser).isMultiple()).toBe(false);
});

test('keyboard focus on mathematical answers exposes the option and retains native MathML', async ({page, origin, pageErrors}) => {
  await openPYQ(page, origin);
  const activate = async target => {
    await tabTo(page, target);
    await page.keyboard.press('Enter');
  };
  await activate(paperEntry(page, 2026, 1).getByRole('button', {name: 'Read instructions →'}));
  await activate(page.getByRole('button', {name: 'Begin full paper →'}));
  const inputs = page.locator('[data-pyq-choice]');
  const palette = page.locator('.pyq-palette button');
  await tabTo(page, inputs.first());
  await expect(inputs.first()).toHaveAccessibleName(/^A The derivative of the function f is decreasing .*0 comma 1/);
  await activate(palette.nth(1));
  await expect(inputs.nth(2)).toHaveAccessibleName('C square root of fraction 5 over 2 end fraction end root');
  await activate(palette.nth(2));
  await tabTo(page, inputs.first());
  await page.keyboard.press('ArrowRight');
  await expect(inputs.nth(1)).toBeFocused();
  await expect(inputs.nth(1)).toBeChecked();
  await expect(inputs.nth(1)).toHaveAccessibleName(/matrix row 1, 1, 1, 1.*row 2, 2, 3, 4.*row 3, 1, 2, 1 end matrix/);
  await expect(page.locator('.pyq-option math mtable')).toHaveCount(4);
  await activate(palette.nth(5));
  await expect(inputs.nth(1)).toHaveAccessibleName('B The distance between the planes P and P subscript 1 end subscript is 30');
  await activate(palette.nth(37));
  await expect(inputs.nth(2)).toHaveAccessibleName(/superscript 235 end superscript U/);
  await expect(inputs.nth(2)).not.toHaveAccessibleName(/\\|\$|undefined/);
  expect(pageErrors).toEqual([]);
});

test('overflowing equations support keyboard scrolling after resize and in open reviews', async ({page, origin, pageErrors}) => {
  const narrow = {width: 320, height: 700};
  const activate = async target => {
    await tabTo(page, target);
    await page.keyboard.press('Enter');
  };
  const pan = async equation => {
    await expect(equation).toHaveAttribute('tabindex', '0');
    await tabTo(page, equation);
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => equation.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
    await page.keyboard.press('ArrowLeft');
    await expect.poll(() => equation.evaluate(el => el.scrollLeft)).toBeLessThan(1);
  };
  await openPYQ(page, origin);
  await activate(paperEntry(page, 2026, 1).getByRole('button', {name: 'Read instructions →'}));
  await activate(page.getByRole('button', {name: 'Begin full paper →'}));
  await activate(page.locator('.pyq-palette button').nth(3));
  const formula = '.katex[tabindex="0"]:has(> math[display="block"])';
  const displayed = page.locator('.pyq-question').locator(formula);
  await expect(displayed).toHaveCount(0);
  await page.setViewportSize(narrow);
  await pan(displayed.first());
  await page.setViewportSize({width: 1366, height: 900});
  await expect(displayed).toHaveCount(0);
  await activate(page.getByRole('button', {name: 'Submit attempt →'}));
  await page.keyboard.press('Enter');
  const review = page.locator('.pyq-review').nth(3);
  await page.setViewportSize(narrow);
  await activate(review.locator('summary'));
  await pan(review.locator(formula).first());
  expect(pageErrors).toEqual([]);
});
