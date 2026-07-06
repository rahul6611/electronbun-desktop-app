/**
 * On Windows, electrobun dev --watch can fail to delete build/ because
 * launcher/bun child processes still hold file locks after kill().
 * This preBuild hook force-stops those processes before rebuild.
 */
if (process.platform !== "win32") {
  process.exit(0);
}

const buildDir = process.env.ELECTROBUN_BUILD_DIR;
if (!buildDir) {
  process.exit(0);
}

await Bun.sleep(350);

const safeDir = buildDir.replace(/'/g, "''");
const ps = `
$dir = '${safeDir}'
Get-CimInstance Win32_Process | Where-Object {
  $_.ExecutablePath -and $_.ExecutablePath.StartsWith($dir)
} | ForEach-Object {
  Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
}
`;

Bun.spawnSync(["powershell", "-NoProfile", "-Command", ps], {
  stdout: "inherit",
  stderr: "inherit",
});

await Bun.sleep(600);
process.exit(0);
