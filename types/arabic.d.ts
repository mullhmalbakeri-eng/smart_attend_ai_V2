declare module 'arabic-reshaper' {
  export function convertArabic(text: string): string;
}

declare module 'rtl-detect' {
  export function isRtl(text: string): boolean;
}

declare module 'bidi-js' {
  interface BidiInstance {
    getReorderedString(text: string): string;
    getReorderSegments(text: string): unknown[];
    getEmbeddingLevels(text: string): number[];
    getBidiCharType(char: string): string;
    getBidiCharTypeName(char: string): string;
    getMirroredCharacter(char: string): string;
    getMirroredCharacters(char: string): string[];
    getMirroredCharactersMap(): Record<string, string>;
    getCanonicalBracket(char: string): string;
    openingToClosingBracket: Record<string, string>;
    closingToOpeningBracket: Record<string, string>;
  }
  
  function bidiFactory(): BidiInstance;
  export = bidiFactory;
}
