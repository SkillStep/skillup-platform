import assert from "node:assert/strict";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  mkdirSync,
  writeFileSync,
  renameSync,
} from "node:fs";
import { isAbsolute, join } from "node:path";
import { randomUUID } from "node:crypto";

export function readProtected(path, limit = 16 * 1024 * 1024) {
  assert.ok(isAbsolute(path) && process.getuid);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const st = fstatSync(fd);
    assert.ok(
      st.isFile() &&
        st.nlink === 1 &&
        st.uid === process.getuid() &&
        !(st.mode & 0o077) &&
        st.size <= limit,
    );
    const bytes = readFileSync(fd);
    assert.ok(bytes.length <= limit);
    return bytes;
  } finally {
    closeSync(fd);
  }
}
export function ownerDir(path, create = false) {
  assert.ok(isAbsolute(path) && process.getuid);
  if (create) mkdirSync(path, { mode: 0o700 });
  const st = lstatSync(path);
  assert.ok(
    st.isDirectory() && !st.isSymbolicLink() && st.uid === process.getuid() && !(st.mode & 0o077),
  );
}
export function writeNew(path, value) {
  writeFileSync(path, JSON.stringify(value, null, 2) + "\n", { mode: 0o600, flag: "wx" });
}
export function replaceState(dir, value, filename = "state.json") {
  assert.ok(["state.json", "monitor.json", "heartbeat.json"].includes(filename));
  ownerDir(dir);
  const tmp = join(dir, "state-" + randomUUID() + ".tmp");
  writeNew(tmp, value);
  renameSync(tmp, join(dir, filename));
}
