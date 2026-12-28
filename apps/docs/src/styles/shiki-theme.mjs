/**
 * A Shiki theme whose colours are the site's CSS custom properties, so code
 * follows the theme toggle without rendering twice. It is quiet on purpose:
 * only keywords, strings and comments differ from the text.
 */
const scope = (scopes, foreground) => ({
  scope: scopes,
  settings: { foreground },
});

export const deskTheme = {
  name: 'stillscan-desk',
  type: /** @type {const} */ ('dark'),
  fg: 'var(--code-text)',
  bg: 'var(--code-bg)',
  colors: {
    'editor.foreground': 'var(--code-text)',
    'editor.background': 'var(--code-bg)',
  },
  settings: [
    {
      settings: {
        foreground: 'var(--code-text)',
        background: 'var(--code-bg)',
      },
    },
    scope(['comment', 'punctuation.definition.comment'], 'var(--code-comment)'),
    scope(
      ['keyword', 'storage', 'constant.language', 'entity.name.tag'],
      'var(--code-keyword)',
    ),
    scope(
      ['keyword.operator', 'storage.type.function.arrow'],
      'var(--code-text)',
    ),
    scope(
      ['keyword.operator.new', 'keyword.operator.expression'],
      'var(--code-keyword)',
    ),
    scope(['string', 'punctuation.definition.string'], 'var(--code-string)'),
  ],
};
