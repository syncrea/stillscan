/** A piece of a sentence. Pieces in backticks are code. */
export interface TextPiece {
  readonly text: string;
  readonly isCode: boolean;
  readonly isStrong?: boolean;
  readonly href?: string;
}

/** Splits `text with `code` in it`, so that data files stay plain strings. */
export const splitCode = (text: string): readonly TextPiece[] =>
  text
    .split('`')
    .map((piece, index) => ({ text: piece, isCode: index % 2 === 1 }))
    .filter((piece) => piece.text !== '');

/** Looks up where the name in a piece of code is explained. */
export type FindLink = (code: string) => string | undefined;

const LINK = /^\[([^\]]+)\]\(([^)]+)\)$/;

/** Like `splitCode`, with `**strong**` words, `[links](/path/)`, and links on the names of things. */
export const splitComment = (
  text: string,
  findLink: FindLink,
): readonly TextPiece[] =>
  text
    .split(/(\*\*.+?\*\*|\[[^\]]+\]\([^)]+\))/)
    .flatMap((part): readonly TextPiece[] => {
      const link = LINK.exec(part);
      if (link) {
        return [{ text: link[1], isCode: false, href: link[2] }];
      }
      return /^\*\*.+\*\*$/.test(part)
        ? splitCode(part.slice(2, -2)).map((piece) => ({
            ...piece,
            isStrong: true,
          }))
        : splitCode(part);
    })
    .map((piece) => {
      const href = piece.isCode ? findLink(piece.text) : undefined;
      return href === undefined ? piece : { ...piece, href };
    });

export type TextBlock =
  | { readonly type: 'paragraph'; readonly text: string }
  | { readonly type: 'list'; readonly items: readonly string[] };

const joinLines = (text: string): string => text.replace(/\s*\n\s*/g, ' ');

/** The paragraphs and lists of a comment. */
export const toBlocks = (text: string): readonly TextBlock[] =>
  text
    .split(/\n\s*\n/)
    .filter((block) => block.trim() !== '')
    .map((block) =>
      block.startsWith('- ')
        ? {
            type: 'list',
            items: block
              .split(/^- /m)
              .filter((item) => item !== '')
              .map((item) => joinLines(item.trim())),
          }
        : { type: 'paragraph', text: joinLines(block.trim()) },
    );
