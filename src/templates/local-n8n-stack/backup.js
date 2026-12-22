// Static programs sent on stdin. Docker arguments never contain configuration or key material.
const common = String.raw`
const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const check = ok => { if (!ok) throw Error('Invalid backup'); };
function keyHash(dir) {
  const config = path.join(dir, 'config');
  check(fs.lstatSync(config).isFile());
  const key = JSON.parse(fs.readFileSync(config, 'utf8')).encryptionKey;
  check(typeof key === 'string' && /^[a-f0-9]{64}$/.test(key));
  return crypto.createHash('sha256').update(key).digest('hex');
}
`;

export const STACK_PROBE = common + String.raw`
const root = '/home/node/.n8n';
let bytes = 0;
function measure(p) {
  const s = fs.lstatSync(p);
  if (s.isDirectory()) for (const name of fs.readdirSync(p)) measure(path.join(p, name));
  else { check(s.isFile() && s.nlink === 1); bytes += s.size; }
}
(async () => {
  measure(root);
  check(fs.statSync(path.join(root, 'database.sqlite')).size > 0);
  const info = fs.statfsSync(root);
  const base = 'http://127.0.0.1:5678';
  const response = await fetch(base + '/healthz/readiness', {redirect: 'error'});
  check(response.ok && (await response.json()).status === 'ok');
  // Public /rest/settings can omit the server version after owner setup.
  const cli = fs.realpathSync('/usr/local/bin/n8n');
  const version = JSON.parse(fs.readFileSync(path.resolve(path.dirname(cli), '../package.json'), 'utf8')).version;
  console.log(JSON.stringify({bytes, version, keyHash: keyHash(root), freeBytes: info.bavail * info.bsize}));
})().catch(() => { process.exitCode = 1; });
`;

export const HELPER_PROBE = `console.log(JSON.stringify({sqlite: !!require('node:sqlite').DatabaseSync}))`;

const inventoryProgram = common + String.raw`
function inventory(root, copy) {
  const hash = crypto.createHash('sha256');
  let bytes = 0;
  function visit(relative) {
    const file = path.join(root, relative);
    const dest = path.join('/copy', relative);
    const s = fs.lstatSync(file);
    check((s.isDirectory() || (s.isFile() && s.nlink === 1)) && !(s.mode & 0o7000));
    const modified = Math.round(s.mtimeMs);
    hash.update(JSON.stringify([relative, s.mode, s.uid, s.gid, modified, s.isFile() ? s.size : null]));
    if (s.isDirectory()) {
      if (copy && relative) fs.mkdirSync(dest, {mode: 0o700});
      for (const name of fs.readdirSync(file).sort()) visit(path.join(relative, name));
    } else {
      if (copy) fs.copyFileSync(file, dest, fs.constants.COPYFILE_EXCL);
      const fd = fs.openSync(file, 'r');
      try {
        const content = crypto.createHash('sha256');
        let size = 0, count;
        while ((count = fs.readSync(fd, buffer)) > 0) {
          size += count;
          content.update(buffer.subarray(0, count));
        }
        check(size === s.size);
        bytes += size;
        hash.update(content.digest());
      } finally { fs.closeSync(fd); }
    }
    if (copy) {
      fs.utimesSync(dest, s.atime, modified / 1000);
      fs.chownSync(dest, s.uid, s.gid);
      fs.chmodSync(dest, s.mode & 0o777);
      const fd = fs.openSync(dest, 'r');
      try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    }
  }
  visit('');
  return {bytes, digest: hash.digest('hex')};
}
const buffer = Buffer.allocUnsafe(128 * 1024);
`;

export const STACK_INVENTORY = inventoryProgram + String.raw`
try { console.log(JSON.stringify(inventory('/source', false))); }
catch { process.exitCode = 1; }
`;

export const STACK_COPY = inventoryProgram + String.raw`
const {DatabaseSync} = require('node:sqlite');
try {
  check(fs.readdirSync('/copy').length === 0);
  const source = inventory('/source', true);
  const copy = inventory('/copy', false);
  check(source.digest === copy.digest && source.bytes === copy.bytes);
  check(keyHash('/source') === keyHash('/copy'));
  const db = new DatabaseSync(path.join('/copy', 'database.sqlite'), {readOnly: true});
  const result = db.prepare('PRAGMA quick_check').all();
  db.close();
  check(result.length === 1 && result[0].quick_check === 'ok');
  console.log(JSON.stringify({...source, keyHash: keyHash('/copy'), quickCheck: 'ok'}));
} catch { process.exitCode = 1; }
`;
