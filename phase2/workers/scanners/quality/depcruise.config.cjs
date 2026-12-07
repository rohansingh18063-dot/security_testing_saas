// dependency-cruiser configuration for the quality scanner. This is OUR config, passed explicitly
// with `--config /opt/quality/depcruise.config.cjs`; scan.sh never lets the tool look for a
// .dependency-cruiser.* file inside /scan (that file is JavaScript and would be executed).
//
// NOTE (uncertainty, NOT run): option names are from dependency-cruiser 16.x as I know it.
// Confirm with `depcruise --help` and a first run. If an option is rejected, the run fails loudly
// (status 'failed' in quality.json), it never silently changes what is analysed.
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      // Only used to make the tool list import loops in summary.violations. Severity 'warn' keeps the
      // exit code at 0; we do not treat cycles as errors.
      name: 'no-circular',
      severity: 'warn',
      comment: 'Files that import each other in a loop.',
      from: {},
      to: { circular: true },
    },
  ],
  options: {
    // Do not walk into installed packages: they are listed as dependencies but not opened.
    doNotFollow: { path: '(^|/)node_modules' },
    // Build output, caches and vendored code are not the team's own code.
    exclude: { path: '(^|/)(dist|build|out|\\.next|coverage|vendor|\\.git|\\.venv|venv|__pycache__)(/|$)' },
    // Count imports that exist only in TypeScript sources (type-only imports) too; the adapter says so.
    tsPreCompilationDeps: true,
    moduleSystems: ['es6', 'cjs'],
    // Resolve the way Node/bundlers usually do. Plain data, no code from the scanned repo.
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      mainFields: ['module', 'main', 'types', 'typings'],
    },
    // Deliberately NOT set: webpackConfig, babelConfig, ruleSet files, cache. A webpack or babel
    // config is JavaScript and would run project code; a cache would write into the read-only /scan.
  },
};
