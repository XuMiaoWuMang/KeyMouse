// Real App + Vite + headless Edge; only the native shell/file chooser is replaced.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
(async () => {
  const { createServer } = await import('vite');
  const server = await createServer({server: {host: '127.0.0.1', port: 0, open: false}});
  await server.listen();
  let browser;
  try {
    browser = await chromium.launch({channel:'msedge', headless:true});
    const page = await browser.newPage({viewport:{width:1280,height:800}});
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    const schema = fs.readFileSync(path.join(__dirname, '../../KeyMouse.Core.Flow.Validation/flow.schema.json'),'utf8');
    await page.addInitScript(value => { window.fixtureSchema = value; }, schema);
    await page.goto(server.resolvedUrls.local[0] + 'tests/editor-session.html');
    assert.match(await page.title(), /KeyMouse/);
    const button = name => page.getByRole('button', { name, exact:true });
    await require('./workspace-layout.cjs')(page);
    for (const [index, label] of ['关键录制','完全录制','管理员关键录制','管理员完全录制'].entries()) {
      if (index === 0) await button(label).click();
      else {
        await button('更多录制方式').click();
        await page.getByRole('menuitem', {name:label, exact:true}).click();
      }
      await page.waitForFunction(n => fixture.recordings.length === n, index + 1);
      await page.evaluate(() => fixture.crash());
      await page.waitForFunction(n => fixture.windowActions.length >= n, 2 * (index + 1));
      assert.deepEqual(await page.evaluate(() => fixture.windowActions.slice(-2)), ['minimize','unminimize']);
      await button('更多录制方式').waitFor();
    }
    assert.deepEqual(await page.evaluate(() => fixture.recordings), [
      ['record_flow','key'], ['record_flow','full'], ['record_flow_elevated','key'], ['record_flow_elevated','full']
    ]);
    const list = page.getByRole('region', {name:'流程步骤', exact:true});
    const rows = list.locator('.step-list-row');
    const nodes = page.locator('.node');
    await button('新建流程').click();
    await list.waitFor();
    await button('添加').click();
    await page.getByRole('menuitem', {name:/等待时间/}).click();
    await rows.first().waitFor();
    await button('撤销').click();
    await rows.first().waitFor({state:'detached'});
    await button('重做').click();
    await rows.first().waitFor();
    const img = page.getByAltText('这一步当时的样子');
    async function openFile(id, selectFirst = true) {
      await button('打开').click();
      await page.locator('.doc .path').filter({hasText:`${id}\\flow.json`}).waitFor();
      assert.ok(await button('撤销').isDisabled() && await button('重做').isDisabled());
      await list.waitFor();
      if (selectFirst) await rows.first().click();
    }
    await openFile('A');
    await img.waitFor();
    const first = await img.getAttribute('src');
    await openFile('B');
    await page.waitForFunction(() => !!fixture.deferred);
    assert.ok(await page.evaluate(url => fixture.released.includes(url), first), 'old Blob must be revoked');
    await openFile('C');
    await img.waitFor();
    await img.evaluate(el => el.decode());
    const current = await img.getAttribute('src');
    assert.notEqual(first, current, 'identical relative names belong to different files');
    await page.evaluate(async () => { fixture.deferred(); await new Promise(requestAnimationFrame); });
    assert.equal(await img.getAttribute('src'), current, 'late reply for B must not overwrite C');
    await button('播放').click();
    await page.waitForFunction(() => fixture.runCount === 1);
    await page.evaluate(() => fixture.crash());
    await page.getByText(/没拿到退出码/).first().waitFor();
    assert.ok(await button('播放').isEnabled(), 'an interrupted run must not leave the toolbar locked');
    assert.deepEqual(await page.evaluate(() => fixture.windowActions), Array.from({length:5}, () => ['minimize','unminimize']).flat());
    await button('更多操作').click();
    await page.getByRole('menuitem', {name:'管理员播放…'}).click();
    await page.waitForFunction(() => fixture.runCount === 2 && fixture.windowActions.length === 11);
    await page.evaluate(() => fixture.crash());
    await page.waitForFunction(() => fixture.windowActions.length === 12);
    assert.deepEqual(await page.evaluate(() => fixture.windowActions.slice(-2)), ['minimize', 'unminimize']);
    await openFile('Large', false);
    await rows.first().waitFor();
    const visibleRows = await rows.count();
    assert.ok(visibleRows > 0 && visibleRows < 500, 'the default list must not mount all 500 steps');
    const scroll = list.locator('.step-list-scroll');
    const failedRow = rows.and(button('断言，498.e1'));
    const branch = rows.and(button('条件分支，498')).locator('..');
    await scroll.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await branch.getByRole('button', {name:'收起分支'}).click();
    await failedRow.waitFor({state:'detached'});
    await scroll.evaluate(el => { el.scrollTop = 0; });
    await branch.waitFor({state:'detached'});
    await button('播放').click();
    await page.waitForFunction(() => fixture.runCount === 3);
    await page.evaluate(() => fixture.failRun());
    const output = page.getByRole('region', {name:'运行输出', exact:true});
    await output.getByText(/计数与预期不符/).first().waitFor();
    const locate = output.getByRole('button', {name:'定位失败步骤', exact:true});
    await locate.click();
    await failedRow.and(list.locator('[aria-pressed="true"]')).waitFor();
    const inspector = page.getByRole('complementary', {name:'步骤详情', exact:true});
    await inspector.getByRole('heading', {name:'断言', exact:true}).waitFor();
    await inspector.getByText('播放失败 · 退出码 3', {exact:true}).waitFor();
    assert.equal(await inspector.getByRole('textbox', {name:'表达式', exact:true}).inputValue(), '1 == 2');
    await page.waitForFunction(() => {
      const viewport = document.querySelector('.step-list-scroll')?.getBoundingClientRect();
      const row = document.querySelector('.step-list-row[data-origin="498.e1"]')?.getBoundingClientRect();
      return viewport && row && row.top >= viewport.top - 1 && row.bottom <= viewport.bottom + 1;
    });
    if (process.env.KEYMOUSE_UI_SHOTS) {
      await page.screenshot({path:path.join(process.env.KEYMOUSE_UI_SHOTS,'step-list-failure.png')});
    }
    await button('流程画布').click();
    await nodes.first().waitFor();
    const visible = await nodes.count();
    assert.ok(visible > 0 && visible < 500, 'the full editor must not mount all 500 nodes');
    await button('收起详情').click();
    await page.keyboard.press('Control+Enter');
    await page.getByText(/计数与预期不符.*试运行只检查/).waitFor();
    await locate.click();
    await inspector.getByText('试运行失败 · 退出码 3', {exact:true}).waitFor();
    assert.equal(await button('流程画布').getAttribute('aria-pressed'), 'true', 'locating a dry-run failure should retain canvas');
    await openFile('Recognition');
    await locate.waitFor({state:'detached'});
    const single = page.getByRole('spinbutton', {name:'单次等待超时（毫秒）', exact:true});
    const total = page.getByRole('spinbutton', {name:'操作总超时（毫秒）', exact:true});
    for (let i = 0; i < 3; i++) {
      await rows.nth(i).click();
      assert.equal(await single.getAttribute('placeholder'), '10000');
      assert.equal(await total.getAttribute('placeholder'), i === 2 ? '30000' : '5000');
      await single.fill(String(3500 + i));
      await total.fill(String(23000 + i));
    }
    await button('保存').click();
    await page.waitForFunction(() => fixture.saved?.path === 'Recognition\\flow.json');
    assert.deepEqual(await page.evaluate(() => fixture.saved.json.steps.map(s => [s.attemptTimeoutMs,s.timeoutMs])),
      [[3500,23000],[3501,23001],[3502,23002]]);
    await button('流程画布').click();
    await button('新建').click();
    await list.waitFor();
    assert.equal(await rows.count(), 0, 'a new flow starts on the list even after using canvas');
    await openFile('Recognition');
    for (let i = 0; i < 3; i++) {
      await rows.nth(i).click();
      assert.equal(await single.inputValue(), String(3500 + i));
      assert.equal(await total.inputValue(), String(23000 + i));
    }
    if (process.env.KEYMOUSE_UI_SHOTS) {
      fs.mkdirSync(process.env.KEYMOUSE_UI_SHOTS, {recursive:true});
      await single.scrollIntoViewIfNeeded();
      await page.screenshot({path:path.join(process.env.KEYMOUSE_UI_SHOTS,'recognition-timeouts.png')});
    }
    const observed = await page.evaluate(() => ({reads: fixture.reads, unexpected: fixture.unexpected}));
    assert.deepEqual(observed.reads, ['A\\flow.json', 'B\\flow.json', 'C\\flow.json']);
    assert.deepEqual(observed.unexpected, []);
    await page.goto(server.resolvedUrls.local[0]);
    await page.getByRole('heading', {name:'流程工作台'}).waitFor();
    assert.equal(await page.getByRole('group', {name:'窗口控制'}).count(), 0, 'a plain browser must not show desktop caption buttons');
    assert.equal(await page.locator('vite-error-overlay').count(), 0);
    assert.deepEqual(errors, []);
    console.log(`PASS: default step list and canvas switch preserve edits; docked inspector at 3 sizes; new/edit/undo/redo/open; stale thumbnail rejected and Blob released; nested failure located and scrolled into view; 500 steps / ${visibleRows} mounted list rows / ${visible} mounted cards; recognition timeouts saved and restored`);
  } finally { await browser?.close(); await server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
