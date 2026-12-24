const assert = require('node:assert/strict');

// Browser renders the real editor and dialog; only native window, tray and disk effects are fixtures.
module.exports = async function checkClose(page, shot) {
  const button = name => page.getByRole('button', {name, exact:true});
  const prompt = page.getByRole('dialog', {name:'关闭编辑器'});
  const radio = (scope, name) => scope.getByRole('radio', {name, exact:true});
  const prefs = (action, ask) => page.waitForFunction(([a,q]) => fixture.prefs.action === a && fixture.prefs.ask === q, [action,ask]);
  const nativeClose = () => page.evaluate(() => fixture.requestClose());
  const restored = () => page.evaluate(() => { fixture.hidden = false; });
  const hidden = () => page.waitForFunction(() => fixture.hidden);
  const dismissed = () => prompt.waitFor({state:'detached'});
  const discardCount = () => page.evaluate(() => fixture.discardPrompts);
  const originalDiscards = await discardCount();

  await button('窗口').click();
  const options = page.getByRole('group', {name:'点击关闭按钮时'});
  await radio(options, '直接退出').check();
  await prefs('exit', true);
  await page.evaluate(() => { fixture.failNextPrefs = true; });
  await radio(options, '隐藏到托盘').click();
  await page.getByRole('alert').filter({hasText:'无法保存关闭设置'}).waitFor();
  assert.ok(await radio(options, '直接退出').isChecked(), 'failed settings writes must restore the last saved selection');

  await nativeClose();
  await prompt.waitFor(); await nativeClose();
  assert.equal(await prompt.count(), 1, 'repeated close requests cannot stack dialogs');
  assert.ok(await radio(prompt, '直接退出').isChecked());
  await radio(prompt, '隐藏到托盘').check(); await prompt.getByLabel('以后都这样').check();
  await page.keyboard.press('Escape'); await dismissed(); await prefs('exit', true);
  await nativeClose(); await radio(prompt, '隐藏到托盘').check();
  await prompt.getByRole('button', {name:'隐藏到托盘'}).click(); await hidden(); await dismissed();
  await prefs('exit', true); await restored();
  await button('关闭窗口').click(); await radio(prompt, '隐藏到托盘').check();
  assert.equal(await prompt.getByLabel('以后都这样').isChecked(), false);
  await prompt.getByLabel('以后都这样').check(); await shot('close-window-choice');
  await prompt.getByRole('button', {name:'隐藏到托盘'}).click(); await hidden(); await dismissed();
  await prefs('tray', false); await restored();
  assert.ok(await radio(options, '隐藏到托盘').isChecked());
  assert.equal(await page.getByLabel('关闭前询问').isChecked(), false, 'the still-open settings view must reflect a remembered choice');
  await nativeClose(); await hidden(); await dismissed();
  assert.equal(await discardCount(), originalDiscards, 'hiding to tray must preserve dirty documents without a discard prompt');

  // Even a remembered hide can be exited explicitly from the tray; dirty data is still guarded.
  await page.evaluate(() => { fixture.confirmClose = false; return fixture.trayQuit(); });
  await page.waitForFunction(n => fixture.discardPrompts === n + 1, originalDiscards);
  assert.equal(await page.evaluate(() => fixture.closed), 1);
  await radio(options, '直接退出').check(); await prefs('exit', false);
  await nativeClose(); await page.waitForFunction(n => fixture.discardPrompts === n + 2, originalDiscards);
  assert.equal(await page.evaluate(() => fixture.closed), 1);
  await page.getByLabel('关闭前询问').check(); await prefs('exit', true);
  await page.evaluate(() => { fixture.confirmClose = true; });
  await nativeClose(); await prompt.waitFor();
  await prompt.getByLabel('以后都这样').check(); await prompt.getByRole('button', {name:'退出 KeyMouse'}).click();
  await page.waitForFunction(() => fixture.closed === 2); await dismissed(); await prefs('exit', false);

  await page.reload(); await page.getByRole('heading', {name:'流程工作台'}).waitFor();
  await nativeClose(); await page.waitForFunction(() => fixture.closed === 1); await dismissed();
  assert.equal(await discardCount(), 0, 'a clean remembered exit needs no confirmation');
  // An unavailable tray must not strand the editor or prevent the user choosing another action.
  await page.evaluate(() => { fixture.setPrefs({action:'tray', ask:false}); fixture.failNextTray = true; });
  await nativeClose(); await prompt.getByRole('alert').waitFor();
  assert.equal(await page.evaluate(() => fixture.hidden), false);
  await prompt.getByRole('button', {name:'取消'}).click(); await dismissed();
  await page.evaluate(() => fixture.setPrefs({action:'tray', ask:true}));
};
