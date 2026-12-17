import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as analysis from '../web/import-analysis.js';

test('only offer available tasks for imported photos, including tags before first index', () => {
  const ready = { built: true, ready: true };
  assert.deepEqual(analysis.availableTasks(ready, {}, { ...ready, taxonomyReady: true, indexedPhotos: 0 }),
    { semantic: true, faces: false, 'smart-tags': true });
});

test('selected jobs wait for indexing and batch face scans', async () => {
  const ids = Array.from({ length: 1001 }, (_, i) => i + 10);
  const calls = [];
  let indexed = false;
  await analysis.runTasks(ids, ['faces', 'semantic', 'smart-tags'], async (task, batch) => {
    if (task === 'smart-tags') assert.ok(indexed);
    calls.push([task, batch]);
    await Promise.resolve();
    if (task === 'semantic') indexed = true;
    return true;
  });
  assert.deepEqual(calls.filter(([task]) => task === 'faces').map(c => c[1]), [ids.slice(0,1000), ids.slice(1000)]);
  assert.deepEqual(calls.filter(([task]) => task !== 'faces'), [['semantic', ids], ['smart-tags', ids]]);
});

test('failed indexing blocks tagging without blocking faces', async () => {
  const calls = [];
  await analysis.runTasks([7], ['semantic', 'smart-tags', 'faces'], async task => {
    calls.push(task);
    return false;
  });
  assert.deepEqual(calls.sort(), ['faces', 'semantic']);
});

test('prompt selects available jobs and enforces the Smart Tags dependency', () => {
  const inputs = ['semantic', 'faces', 'smart-tags'].map(value => ({ value }));
  const run = {};
  analysis.configureChoices(inputs, {semantic:true, faces:true, 'smart-tags':true}, run);
  assert.ok(inputs.every(input => input.checked));
  inputs[0].checked = false;
  inputs[0].onchange();
  assert.equal(inputs[2].checked, false);
  inputs[2].checked = true;
  inputs[2].onchange();
  assert.equal(inputs[0].checked, true);
});

test('only completed matching imports open a prompt', () => {
  const progress = {import_id:2, new_photo_ids:[42]};
  assert.deepEqual(analysis.importPhotos(progress, 2), [42]);
  assert.deepEqual(analysis.importPhotos(progress, 1), []);
  assert.deepEqual(analysis.importPhotos({...progress, is_running:true}, 2), []);
});

test('submit only selected photos and poll the returned job', async () => {
  const api = {
    post: async (url, body) => {
      assert.equal(url, '/api/semantic/jobs');
      assert.deepEqual(body, {scope:'selected', media_ids:[42], force:false});
      return {job_id:3};
    },
    get: async url => {
      assert.equal(url, '/api/semantic/jobs/3');
      return {id:3, state:'completed'};
    }
  };
  const job = await analysis.submitJob(api, 'semantic', [42], new AbortController().signal, () => {});
  assert.equal(job.state, 'completed');
});

test('successful last face batch preserves earlier failed and skipped photos', async () => {
  const ids = Array.from({length: 1002}, (_, i) => i + 1);
  const summary = await analysis.runTasks(ids, ['faces'], async (_, batch) =>
    batch.length === 1000
      ? {state:'completed', processed:995, skipped:3, failed:2}
      : {state:'completed', processed:2});
  assert.deepEqual(summary, {processed:997, skipped:3, failed:2, unknown:0, unattempted:0});
});

test('cancelled face scan counts remaining photos and later batches as unattempted', async () => {
  const ids = Array.from({length: 2100}, (_, i) => i + 1);
  const summary = await analysis.runTasks(ids, ['faces'], async () =>
    ({state:'cancelled', processed:10, failed:1, remaining:989}));
  assert.deepEqual(summary, {processed:10, skipped:0, failed:1, unknown:0, unattempted:2089});
});

test('lost face response separates unknown outcomes from batches never sent', async () => {
  const ids = Array.from({length: 2100}, (_, i) => i + 1);
  const summary = await analysis.runTasks(ids, ['faces'], async (_, batch) =>
    batch[0] === 1 ? {state:'completed', processed:999, failed:1} : {state:'unknown'});
  assert.deepEqual(summary, {processed:999, skipped:0, failed:1, unknown:1000, unattempted:100});
});

test('face results are available while semantic indexing is still running', async () => {
  let finishIndex;
  const pending = new Promise(resolve => { finishIndex = resolve; });
  let shown;
  const run = analysis.runTasks([1], ['faces', 'semantic'], async task =>
    task === 'faces' ? {state:'completed', failed:1} : pending,
    totals => { shown = totals; });
  await new Promise(resolve => setImmediate(resolve));
  finishIndex(true);
  assert.equal(shown?.failed, 1);
  await run;
});
