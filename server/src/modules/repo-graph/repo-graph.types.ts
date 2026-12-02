export interface ExtractedFileSymbols {
  imports: string[];
  exports: string[];
  implementsInterfaces: string[];
}

export interface LanguageExtractorContext {
  filePath: string;
  allFiles: ReadonlySet<string>;
  goModuleName?: string;
}

export interface LanguageExtractor {
  readonly id: string;
  readonly extensions: readonly string[];
  extract(
    source: string,
    context: LanguageExtractorContext,
  ): ExtractedFileSymbols;
}

export interface FileNode {
  path: string;
  imports: string[];
  importedBy: string[];
  exports: string[];
  implementsInterfaces: string[];
}

export interface RepoGraph {
  nodes: Map<string, FileNode>;
  implementationsByInterface: Map<string, string[]>;
}

export interface BuildRepoGraphOptions {
  extractors?: LanguageExtractor[];
  maxFiles?: number;
}

export interface FormatNeighborhoodOptions {
  maxNeighborsPerFile?: number;
}
