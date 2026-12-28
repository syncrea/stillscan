import nx from '@nx/eslint-plugin';

export default [
  ...nx.configs['flat/base'],
  ...nx.configs['flat/typescript'],
  ...nx.configs['flat/javascript'],
  {
    ignores: ['**/dist', '**/out-tsc', '**/vitest.config.*.timestamp*'],
  },
  {
    files: ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.jsx'],
    rules: {
      '@nx/enforce-module-boundaries': [
        'error',
        {
          // The internal libs are bundled into @syncrea/stillscan from source by
          // tsdown, so they intentionally have no build target of their own.
          enforceBuildableLibDependency: false,
          allow: ['^.*/eslint(\\.base)?\\.config\\.[cm]?[jt]s$'],
          // Dependency direction (AGENTS.md): core depends on nothing, stages
          // never depend on each other, and everything outside the SDK uses it
          // through the published package.
          depConstraints: [
            {
              sourceTag: 'layer:core',
              onlyDependOnLibsWithTags: [],
            },
            {
              sourceTag: 'layer:graphics',
              onlyDependOnLibsWithTags: ['layer:core'],
            },
            {
              sourceTag: 'layer:stage',
              onlyDependOnLibsWithTags: ['layer:core', 'layer:graphics'],
            },
            {
              sourceTag: 'layer:session',
              onlyDependOnLibsWithTags: ['layer:core'],
            },
            {
              sourceTag: 'layer:public',
              onlyDependOnLibsWithTags: [
                'layer:core',
                'layer:graphics',
                'layer:stage',
                'layer:session',
              ],
            },
            {
              sourceTag: 'layer:model',
              onlyDependOnLibsWithTags: ['layer:public'],
            },
            {
              sourceTag: 'layer:ui',
              onlyDependOnLibsWithTags: ['layer:public'],
            },
            {
              sourceTag: 'layer:docs',
              onlyDependOnLibsWithTags: [
                'layer:public',
                'layer:model',
                'layer:ui',
              ],
            },
          ],
        },
      ],
    },
  },
  {
    files: [
      '**/*.ts',
      '**/*.tsx',
      '**/*.cts',
      '**/*.mts',
      '**/*.js',
      '**/*.jsx',
      '**/*.cjs',
      '**/*.mjs',
    ],
    // Rules from docs/typescript.md, enforced rather than only documented.
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'TSEnumDeclaration',
          message:
            'Use a string literal union instead of an enum (docs/typescript.md).',
        },
      ],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/explicit-module-boundary-types': 'error',
      '@typescript-eslint/consistent-type-definitions': ['error', 'interface'],
      'prefer-const': 'error',
      eqeqeq: ['error', 'always'],
    },
  },
  {
    // Tool config files (vitest, eslint) need default exports; source code does not.
    files: ['**/src/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'TSEnumDeclaration',
          message:
            'Use a string literal union instead of an enum (docs/typescript.md).',
        },
        {
          selector: 'ExportDefaultDeclaration',
          message: 'Use named exports only (docs/typescript.md).',
        },
      ],
    },
  },
];
