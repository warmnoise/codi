const path = require('path');
const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');

const workspaceRoot = path.resolve(__dirname, '../..');
const mobileNodeModules = path.resolve(__dirname, 'node_modules');
const rootNodeModules = path.resolve(workspaceRoot, 'node_modules');

const babelRuntimeRoot = path.dirname(
  require.resolve('@babel/runtime/package.json')
);

const babelRuntimeNodeModules = path.dirname(babelRuntimeRoot);

module.exports = mergeConfig(getDefaultConfig(__dirname), {
  watchFolders: [
    workspaceRoot,
    path.resolve(workspaceRoot, 'node_modules/.pnpm'),
  ],
  resolver: {
    unstable_enablePackageExports: false,
    nodeModulesPaths: [
      mobileNodeModules,
      babelRuntimeNodeModules,
      rootNodeModules,
    ],
  },
});
