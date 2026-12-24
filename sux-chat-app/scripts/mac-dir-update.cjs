const { writeFile } = require('node:fs/promises');
const path = require('node:path');

// electron-builder only writes macOS update metadata for zip/dmg targets.
// Include it before signing local --dir builds as well.
module.exports = async ({ electronPlatformName, targets, packager, appOutDir }) => {
  if (electronPlatformName !== 'darwin' || targets.some(t => ['zip', 'dmg'].includes(t.name))) return;
  const feed = packager.config.publish?.[0];
  if (feed?.provider !== 'generic' || !feed.url) throw new Error('Missing macOS update feed');
  const file = path.join(packager.getResourcesDir(appOutDir), 'app-update.yml');
  const config = { provider: feed.provider, url: feed.url, updaterCacheDirName: packager.appInfo.updaterCacheDirName };
  // JSON is valid YAML. Keep an existing builder-generated file intact.
  await writeFile(file, JSON.stringify(config, null, 2), { flag: 'wx' }).catch(error => {
    if (error.code !== 'EEXIST') throw error;
  });
};
