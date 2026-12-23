const path = require('node:path');
const { execFileSync } = require('node:child_process');

function build() {
  const dir = path.resolve(__dirname, '../electron/macos');
  const headers = path.resolve(path.dirname(process.execPath), '../include/node');
  execFileSync('xcrun', ['clang', '-bundle', '-fobjc-arc', '-framework', 'AppKit',
    '-arch', 'arm64', '-arch', 'x86_64', '-mmacosx-version-min=10.14',
    '-undefined', 'dynamic_lookup', '-I', headers, path.join(dir, 'glass.m'),
    '-o', path.join(dir, 'glass.node')], { stdio: 'inherit' });
}
module.exports = async context => {
  if (context.electronPlatformName === 'darwin') build();
};
if (require.main === module) build();
