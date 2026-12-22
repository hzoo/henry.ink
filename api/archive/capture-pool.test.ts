import { afterAll, expect, test } from "bun:test";
import { CapturePool } from "@/api/archive/capture-pool";

const command = [process.execPath, `${import.meta.dir}/../../tests/fixtures/capture-child.ts`];
const pool = new CapturePool({ command, timeoutMs: 5_000 });
const pid = async (path: string) => (await pool.run(`https://example.com${path}`)).title;
afterAll(() => pool.close());

test("a page that crashes the CSS parser fails alone and the next page still works", async () => {
  await pool.warm();
  const first = await pid("/page");
  expect(await pid("/page")).toBe(first);
  await expect(pool.run("https://example.com/crash")).rejects.toMatchObject({ status: 422 });
  expect(await pid("/page")).not.toBe(first);
});

test("a page that never finishes is stopped while others are served", async () => {
  const impatient = new CapturePool({ command, timeoutMs: 1_500 });
  try {
    await impatient.warm();
    const stuck = impatient.run("https://example.com/hang");
    expect((await impatient.run("https://example.com/page")).url).toBe("https://example.com/page");
    await expect(stuck).rejects.toMatchObject({ status: 504 });
  } finally { impatient.close(); }
});

test("known failures keep their status and their process; memory loss and bloat replace it", async () => {
  const first = await pid("/page");
  await expect(pool.run("https://example.com/refused")).rejects.toMatchObject({ status: 404, message: "Page not found" });
  expect(await pid("/page")).toBe(first);
  await expect(pool.run("https://example.com/memory")).rejects.toMatchObject({ status: 413 });
  const second = await pid("/bloated");
  expect(await pid("/page")).not.toBe(second);
});

test("warming fails when captures cannot start", async () => {
  const broken = new CapturePool({ command: [process.execPath, "-e", "process.exit(1)"] });
  await expect(broken.warm()).rejects.toThrow("before it was ready");
  await expect(broken.run("https://example.com/page")).rejects.toMatchObject({ status: 422 });
});

test("the real capture process starts and reports a refused address", async () => {
  const real = new CapturePool();
  try {
    await real.warm();
    await expect(real.run("https://localhost/")).rejects.toMatchObject({ status: 403 });
  } finally { real.close(); }
});
