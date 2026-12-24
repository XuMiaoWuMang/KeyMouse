const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Reuse the real editor session and its native IPC fixture. Never write user files
// or start a real recording just to exercise views, palettes and viewport changes.
module.exports = async function checkWorkspace(page) {
  const button = name => page.getByRole('button', { name, exact: true });
  const shot = async name => {
    if (!process.env.KEYMOUSE_UI_SHOTS) return;
    fs.mkdirSync(process.env.KEYMOUSE_UI_SHOTS, {recursive: true});
    await page.screenshot({path: path.join(process.env.KEYMOUSE_UI_SHOTS, `${name}.png`)});
  };
  const fits = async (el, viewport) => {
    const b = await el.boundingBox();
    assert.ok(b && b.width > 0 && b.height > 0 && b.x >= -1 && b.y >= -1 &&
      b.x + b.width <= viewport.width + 1 && b.y + b.height <= viewport.height + 1,
      `Control outside ${viewport.width}×${viewport.height}: ${JSON.stringify(b)}`);
    return b;
  };
  const checkHeader = async viewport => {
    const header = await fits(page.locator('header.topbar'), viewport);
    const brand = await fits(button('流程工作台'), viewport);
    assert.equal(header.height, viewport.width <= 850 ? 44 : 48, 'keep the title row compact');
    assert.ok(Math.abs((brand.y + brand.height) - (header.y + header.height)) < 1,
      'the logo and title row dividers must align');
    return header;
  };
  await page.getByRole('heading', {name:'流程工作台'}).waitFor();
  await checkHeader(page.viewportSize());
  await shot('workspace-home');
  const caption = page.getByRole('group', {name:'窗口控制'});
  await caption.getByRole('button', {name:'最大化窗口'}).click();
  await button('还原窗口').click();
  await button('最大化窗口').waitFor();
  // The OS, not the last button click, is authoritative (e.g. a title double-click or Win+Up).
  await page.evaluate(() => fixture.resizeWindow(true));
  await button('还原窗口').waitFor();
  await page.evaluate(() => fixture.resizeWindow(false));
  await button('最大化窗口').waitFor();
  await button('最小化窗口').focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => fixture.windowActions.includes('minimize'));
  assert.ok(await button('播放').isDisabled());
  assert.ok(await button('关键录制').isEnabled());
  assert.equal(await page.getByRole('group', {name:'文件与编辑'}).count(), 0);
  await button('打开示例：计数与断言').click();
  const list = page.locator('.step-list');
  const listStep = list.getByRole('button', {name:'断言，3', exact:true});
  await listStep.waitFor();
  assert.equal(await button('步骤列表').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('.node').count(), 0, 'the sample should open directly in the step list');
  await shot('workspace-step-list');
  await listStep.click();
  assert.equal(await listStep.getAttribute('aria-pressed'), 'true');
  const step = button('断言，3');
  const inspector = page.getByRole('complementary', {name:'步骤详情'});
  await inspector.getByRole('heading', {name:'断言'}).waitFor();
  const right = inspector.getByRole('textbox', {name:'右值'});
  assert.equal(await right.inputValue(), '2');
  await right.fill('3');
  await shot('workspace-step-inspector');
  await button('流程画布').click();
  await step.and(page.locator('.node.selected')).waitFor();
  assert.equal(await button('流程画布').getAttribute('aria-pressed'), 'true');
  assert.equal(await right.inputValue(), '3', 'switching to canvas must keep the unsaved edit');
  const desktop = page.viewportSize();
  for (const viewport of [desktop, {width:892, height:632}, {width:760, height:520}]) {
    await page.setViewportSize(viewport);
    // ResizeObserver must update culling and pan before we inspect the physical bounds.
    await step.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    const canvas = await fits(page.locator('.canvas-stage'), viewport);
    const details = await fits(inspector, viewport);
    const card = await fits(step, viewport);
    assert.ok(canvas.x + canvas.width <= details.x + 1 && card.x >= canvas.x && card.x + card.width <= details.x + 1,
      'docking the inspector must not cover the selected node');
    for (const name of ['播放','添加','保存','收起详情','输出']) await fits(button(name), viewport);
    const actions = await fits(page.getByRole('group', {name:'录制与运行'}), viewport);
    const header = await checkHeader(viewport);
    const controls = await fits(caption, viewport);
    assert.ok(controls.y >= header.y && controls.y + controls.height <= header.y + header.height - 1,
      'square window controls must fit above the title row divider');
    for (const control of await caption.getByRole('button').all()) {
      const b = await fits(control, viewport);
      assert.ok(b.width >= 36 && Math.abs(b.width - b.height) < 0.1, 'each caption hit target must be square');
    }
    assert.ok(actions.x + actions.width <= controls.x && actions.y >= controls.y &&
      actions.y + actions.height <= controls.y + controls.height && Math.abs(controls.x + controls.width - viewport.width) <= 1,
      'window controls must share the top row without overlapping the run tools');
    await fits(page.getByRole('slider', {name:'文字识别'}), viewport);
    if (viewport.width === 892) await shot('workspace-canvas');
  }
  await button('流程工作台').click();
  await page.getByRole('button', {name:/继续编辑/}).waitFor();
  assert.ok(await button('播放').isDisabled(), 'home must not accidentally play a hidden document');
  await button('设置').click();
  await caption.waitFor();
  for (const [name, id] of [['暖砂','kraft'],['深海','night']]) {
    await page.getByRole('button', {name:new RegExp(name)}).click();
    await page.waitForFunction(value => document.documentElement.dataset.theme === value && fixture.theme === value, id);
  }
  await button('返回流程').click();
  assert.equal(await button('流程画布').getAttribute('aria-pressed'), 'true', 'returning from Settings must keep the chosen view');
  assert.equal(await right.inputValue(), '3', 'returning from Settings must keep the selected step and unsaved edit');
  await shot('workspace-night-compact');
  await button('步骤列表').click();
  assert.equal(await listStep.getAttribute('aria-pressed'), 'true');
  assert.equal(await right.inputValue(), '3', 'switching back to the list must keep the unsaved edit');
  await page.locator('.unsaved').waitFor();
  await page.evaluate(() => { fixture.confirmClose = false; });
  await button('关闭窗口').click();
  const close = page.getByRole('dialog', {name:'关闭编辑器'});
  await close.getByRole('radio', {name:'直接退出'}).check();
  await close.getByLabel('以后都这样').check();
  await close.getByRole('button', {name:'退出 KeyMouse'}).click();
  await page.waitForFunction(() => fixture.discardPrompts === 1);
  await close.waitFor({state:'detached'});
  assert.equal(await right.inputValue(), '3', 'cancelling close must keep the unsaved edit');
  assert.equal(await page.evaluate(() => fixture.closed), 0);
  assert.deepEqual(await page.evaluate(() => fixture.prefs), {action:'tray',ask:true}, 'cancelled discard must not remember');
  await page.evaluate(() => { fixture.confirmClose = true; });
  await button('关闭窗口').click();
  await close.getByRole('radio', {name:'直接退出'}).check();
  await close.getByRole('button', {name:'退出 KeyMouse'}).click();
  await page.waitForFunction(() => fixture.closed === 1);
  assert.deepEqual(await page.evaluate(() => fixture.windowActions), ['minimize','close','close']);
  await button('输出').click();
  await page.getByRole('region', {name:'运行输出'}).waitFor();
  assert.equal(await button('输出').getAttribute('aria-expanded'), 'true');
  await button('输出').click();
  await button('设置').click();
  await page.getByRole('button', {name:/雾白/}).click();
  await page.waitForFunction(() => fixture.theme === 'paper');
  await page.setViewportSize(desktop);
  await require('./window-close.cjs')(page, shot);
  assert.deepEqual(await page.evaluate(() => fixture.unexpected), []);
  // Isolate this test's unsaved, fixture-only document from subsequent IPC regressions.
  await page.reload();
  await page.getByRole('heading', {name:'流程工作台'}).waitFor();
};
