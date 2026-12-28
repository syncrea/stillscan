/**
 * Reads the type declarations of a published package and turns them into data
 * for the API reference. The declarations are what an app's editor shows, so
 * the reference cannot say anything else.
 */
import ts from 'typescript';

/** A piece of a signature. */
export interface SignaturePiece {
  readonly text: string;
  /** The declared name or the quoted value it stands for, to link from. */
  readonly reference?: string;
}

export type Signature = readonly SignaturePiece[];

export interface ApiDoc {
  /** Paragraphs and lists, as written in the comment. */
  readonly text: string;
  /** From `@defaultValue`. */
  readonly defaultValue?: string;
  /** From `@example`, without the fence. */
  readonly example?: string;
}

export interface ApiMember {
  readonly name: string;
  readonly isOptional: boolean;
  /** For a method the parameters and the result, otherwise the type. */
  readonly signature: Signature;
  readonly isMethod: boolean;
  readonly doc: ApiDoc;
}

/** One of several shapes or values a type can have. */
export interface ApiVariant {
  /** For a value or another type. Left out when `members` say it all. */
  readonly signature?: Signature;
  readonly doc: ApiDoc;
  readonly members: readonly ApiMember[];
}

export type ApiKind = 'function' | 'constant' | 'interface' | 'type';

export interface ApiEntry {
  readonly name: string;
  readonly kind: ApiKind;
  readonly packageName: string;
  /** Whether an app can import it by its name. */
  readonly isExported: boolean;
  readonly signature: Signature;
  readonly doc: ApiDoc;
  readonly members: readonly ApiMember[];
  readonly variants: readonly ApiVariant[];
  /** The declared names and quoted values it mentions, in order of appearance. */
  readonly references: readonly string[];
}

export interface PackageSource {
  readonly packageName: string;
  /** The text of its `.d.ts` file. */
  readonly declarations: string;
}

type Declaration =
  ts.InterfaceDeclaration | ts.TypeAliasDeclaration | ts.VariableDeclaration;

interface Declared {
  readonly node: Declaration;
  readonly file: ts.SourceFile;
  readonly packageName: string;
  readonly isExported: boolean;
}

// --- comments ----------------------------------------------------------------

const stripStars = (comment: string): string =>
  comment
    .replace(/^\/\*\*\s?|\s*\*\/$/g, '')
    .split('\n')
    .map((line) => line.replace(/^\s*\* ?/, ''))
    .join('\n')
    .trim();

/** Splits a TSDoc comment into its text and the tags that the reference shows. */
export const parseComment = (comment: string): ApiDoc => {
  const [text, ...tags] = stripStars(comment).split(/^(?=@\w)/m);
  const tag = (name: string): string | undefined =>
    tags
      .find((candidate) => candidate.startsWith(`@${name}`))
      ?.slice(name.length + 1)
      .trim();
  const defaultValue = tag('defaultValue');
  const example = tag('example')?.replace(/^```\w*\n|\n```$/g, '');
  return {
    text: text.trim(),
    ...(defaultValue && { defaultValue }),
    ...(example && { example }),
  };
};

/**
 * The comment in front of a node. Read from the text, because the compiler
 * keeps none for the members of a union.
 */
const docOf = (node: ts.Node, file: ts.SourceFile): ApiDoc => {
  const before = file.text.slice(node.getFullStart(), node.getStart(file));
  return parseComment(before.match(/\/\*\*[\s\S]*?\*\//g)?.at(-1) ?? '');
};

// --- signatures --------------------------------------------------------------

/** The code between two positions on one line, without comments, and with references. */
const readSignature = (
  file: ts.SourceFile,
  start: number,
  end: number,
  isKnown: (name: string) => boolean,
): Signature => {
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    false,
    ts.LanguageVariant.Standard,
    file.text.slice(start, end),
  );
  const pieces: SignaturePiece[] = [];
  let hasSpace = false;
  let previous: ts.SyntaxKind | undefined;
  for (
    let kind = scanner.scan();
    kind !== ts.SyntaxKind.EndOfFileToken;
    kind = scanner.scan()
  ) {
    if (
      kind > ts.SyntaxKind.EndOfFileToken &&
      kind <= ts.SyntaxKind.LastTriviaToken
    ) {
      hasSpace = true;
      continue;
    }
    // Everything is read-only, so the word would only be in the way.
    if (
      kind === ts.SyntaxKind.ReadonlyKeyword &&
      (previous === ts.SyntaxKind.OpenBraceToken ||
        previous === ts.SyntaxKind.SemicolonToken)
    ) {
      continue;
    }
    const text = scanner.getTokenText().replace(/^"(.*)"$/, "'$1'");
    if (hasSpace && previous !== undefined) {
      pieces.push({ text: ' ' });
    }
    const isReference =
      kind === ts.SyntaxKind.StringLiteral ||
      (kind === ts.SyntaxKind.Identifier && isKnown(text));
    pieces.push(isReference ? { text, reference: text } : { text });
    hasSpace = false;
    previous = kind;
  }
  return joinPlain(pieces);
};

/** Joins neighbours without a reference. */
const joinPlain = (pieces: Signature): Signature =>
  pieces.reduce<readonly SignaturePiece[]>((joined, piece) => {
    const last = joined.at(-1);
    return last && !last.reference && !piece.reference
      ? [...joined.slice(0, -1), { text: last.text + piece.text }]
      : [...joined, piece];
  }, []);

export const signatureText = (signature: Signature): string =>
  signature.map(({ text }) => text).join('');

// --- declarations ------------------------------------------------------------

const isExportedStatement = (statement: ts.Statement): boolean =>
  ts.canHaveModifiers(statement) &&
  (ts.getModifiers(statement) ?? []).some(
    ({ kind }) => kind === ts.SyntaxKind.ExportKeyword,
  );

const readDeclarations = ({
  packageName,
  declarations,
}: PackageSource): readonly Declared[] => {
  const file = ts.createSourceFile(
    `${packageName}.d.ts`,
    declarations,
    ts.ScriptTarget.Latest,
    true,
  );
  const exported = new Set(
    file.statements.flatMap((statement) =>
      ts.isExportDeclaration(statement) &&
      statement.exportClause &&
      ts.isNamedExports(statement.exportClause)
        ? statement.exportClause.elements.map(({ name }) => name.text)
        : [],
    ),
  );
  return file.statements.flatMap((statement) => {
    const nodes: readonly Declaration[] = ts.isVariableStatement(statement)
      ? statement.declarationList.declarations
      : ts.isInterfaceDeclaration(statement) ||
          ts.isTypeAliasDeclaration(statement)
        ? [statement]
        : [];
    return nodes.map((node) => ({
      node,
      file,
      packageName,
      isExported:
        isExportedStatement(statement) || exported.has(node.name.getText(file)),
    }));
  });
};

const toEntry = (
  { node, file, packageName, isExported }: Declared,
  isKnown: (name: string) => boolean,
): ApiEntry => {
  const name = node.name.getText(file);
  const isOther = (candidate: string): boolean =>
    candidate !== name && isKnown(candidate);
  const read = (start: number, end: number): Signature =>
    readSignature(file, start, end, isOther);
  const readNode = (target: ts.Node): Signature =>
    read(target.getStart(file), target.end);

  /** An unpacked parameter shows the names of the implementation; one name says as much. */
  const readParameters = (
    parameters: ts.NodeArray<ts.ParameterDeclaration>,
  ): Signature => [
    { text: '(' },
    ...parameters.flatMap((parameter, index) => {
      const isUnpacked = ts.isObjectBindingPattern(parameter.name);
      const label = isUnpacked ? 'options' : parameter.name.getText(file);
      return [
        {
          text: `${index > 0 ? ', ' : ''}${label}${parameter.questionToken ? '?' : ''}: `,
        },
        ...(parameter.type ? readNode(parameter.type) : []),
      ];
    }),
    { text: ')' },
  ];
  const readCall = (
    { parameters, type }: ts.SignatureDeclarationBase,
    arrow: string,
  ): Signature =>
    joinPlain([
      ...readParameters(parameters),
      { text: arrow },
      ...(type ? readNode(type) : []),
    ]);

  const readMembers = (
    members: ts.NodeArray<ts.TypeElement>,
  ): readonly ApiMember[] =>
    members.flatMap((member) => {
      const isMethod = ts.isMethodSignature(member);
      if (!isMethod && !ts.isPropertySignature(member)) {
        return [];
      }
      return [
        {
          name: member.name.getText(file),
          isOptional: member.questionToken !== undefined,
          isMethod,
          signature: isMethod
            ? readCall(member, ': ')
            : member.type
              ? readNode(member.type)
              : [],
          doc: docOf(member, file),
        },
      ];
    });

  const readVariants = (type: ts.TypeNode): readonly ApiVariant[] => {
    if (!ts.isUnionTypeNode(type)) {
      return [];
    }
    const variants = type.types.map((option): ApiVariant => {
      const doc = docOf(option, file);
      return ts.isTypeLiteralNode(option)
        ? { doc, members: readMembers(option.members) }
        : { doc, members: [], signature: readNode(option) };
    });
    // A plain list of values is said by the signature already.
    return variants.some(({ doc, members }) => doc.text || members.length > 0)
      ? variants
      : [];
  };

  const describe = (): Pick<
    ApiEntry,
    'kind' | 'signature' | 'members' | 'variants'
  > => {
    if (ts.isInterfaceDeclaration(node)) {
      return {
        kind: 'interface',
        // Up to the brace: the type parameters and what it extends.
        signature: read(node.name.getStart(file), node.members.pos - 1),
        members: readMembers(node.members),
        variants: [],
      };
    }
    if (ts.isTypeAliasDeclaration(node)) {
      const { type } = node;
      const isShape = ts.isTypeLiteralNode(type);
      const variants = readVariants(type);
      return {
        kind: 'type',
        signature: read(
          node.name.getStart(file),
          isShape || variants.length > 0
            ? (node.typeParameters?.end ?? node.name.end)
            : type.end,
        ),
        members: isShape ? readMembers(type.members) : [],
        variants,
      };
    }
    const { type } = node;
    const isFunction = type !== undefined && ts.isFunctionTypeNode(type);
    return {
      kind: isFunction ? 'function' : 'constant',
      signature: isFunction
        ? joinPlain([{ text: name }, ...readCall(type, ': ')])
        : readNode(node),
      members: [],
      variants: [],
    };
  };

  const described = describe();
  const mentioned = [
    described.signature,
    ...described.members.map(({ signature }) => signature),
    ...described.variants.flatMap(({ signature = [], members }) => [
      signature,
      ...members.map((member) => member.signature),
    ]),
  ].flatMap((signature) =>
    signature.flatMap(({ reference }) => reference ?? []),
  );
  // The comment of a constant is in front of the whole statement.
  const commented = ts.isVariableDeclaration(node) ? node.parent.parent : node;
  return {
    name,
    packageName,
    isExported,
    doc: docOf(commented, file),
    ...described,
    references: [...new Set(mentioned)],
  };
};

/** Everything the packages declare, exported or only used by something exported. */
export const readApi = (
  sources: readonly PackageSource[],
): readonly ApiEntry[] => {
  const declared = sources.flatMap(readDeclarations);
  const names = new Set(
    declared.map(({ node, file }) => node.name.getText(file)),
  );
  return declared.map((one) => toEntry(one, (name) => names.has(name)));
};
