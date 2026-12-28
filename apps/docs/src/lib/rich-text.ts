/** A piece of a sentence. Pieces in backticks are code. */
export interface TextPiece {
  readonly text: string;
  readonly isCode: boolean;
}

/** Splits `text with `code` in it`, so that data files stay plain strings. */
export const splitCode = (text: string): readonly TextPiece[] =>
  text
    .split('`')
    .map((piece, index) => ({ text: piece, isCode: index % 2 === 1 }))
    .filter((piece) => piece.text !== '');
