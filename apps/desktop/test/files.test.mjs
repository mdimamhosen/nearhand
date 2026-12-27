import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { safeName, createReceiver, createHasher } from '../files.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'nearhand-test-'));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

test('safeName removes paths, control and reserved names', () => {
  assert.equal(safeName('../../etc/passwd'), 'passwd');
  assert.equal(safeName('C:\\Windows\\evil.exe'), 'evil.exe');
  assert.equal(safeName('a<b>c:d"e|f?g*h.txt'), 'a_b_c_d_e_f_g_h.txt');
  assert.equal(safeName('...'), 'file');
  assert.equal(safeName(''), 'file');
  assert.equal(safeName('CON.txt'), 'file-CON.txt');
  assert.equal(safeName('invoice\u202Etxt.exe'), 'invoice_txt.exe'); // right-to-left override trick
  const long = safeName('x'.repeat(300) + '.pdf');
  assert.equal(long.length, 120); assert.ok(long.endsWith('.pdf'));
});

test('receives a file, checks it and never overwrites', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'report.pdf'), 'old');
  const r = createReceiver(dir);
  const data = crypto.randomBytes(50_000);
  const { id, name } = r.begin('report.pdf', data.length);
  assert.equal(name, 'report (1).pdf');
  assert.ok(r.chunk(id, data.subarray(0, 20_000)));
  assert.ok(r.chunk(id, data.subarray(20_000)));
  const res = r.end(id, sha(data));
  assert.equal(res.ok, true);
  assert.deepEqual(fs.readFileSync(r.pathOf(id)), data);
  assert.equal(fs.readFileSync(path.join(dir, 'report.pdf'), 'utf8'), 'old');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['report (1).pdf', 'report.pdf']);
});

test('deletes damaged, incomplete and oversized transfers', () => {
  const dir = tmp();
  const r = createReceiver(dir);
  const a = r.begin('a.bin', 4); r.chunk(a.id, new Uint8Array([1, 2, 3, 4]));
  assert.match(r.end(a.id, sha(Buffer.from([9, 9, 9, 9]))).reason, /damaged/);
  const b = r.begin('b.bin', 4); r.chunk(b.id, new Uint8Array([1, 2]));
  assert.match(r.end(b.id, 'x').reason, /incomplete/);
  const c = r.begin('c.bin', 2);
  assert.equal(r.chunk(c.id, new Uint8Array([1, 2, 3])), false);
  assert.equal(r.end(c.id, 'x').ok, false);
  assert.throws(() => r.begin('d.bin', 5 * 1024 ** 3), /too large/);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('hasher matches node crypto', () => {
  const h = createHasher();
  const id = h.start();
  h.update(id, new Uint8Array([1, 2])); h.update(id, new Uint8Array([3]));
  assert.equal(h.end(id), sha(Buffer.from([1, 2, 3])));
  assert.equal(h.end(id), null);
});
