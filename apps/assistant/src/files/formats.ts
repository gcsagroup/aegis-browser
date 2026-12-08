/** The same explicit policy is used at UI, HTTP and model-tool boundaries. */
export const FILE_LIMITS = { bytes: 20 * 1024 * 1024, count: 4, extractedCharacters: 2_000_000, readCharacters: 12_000, generatedCharacters: 120_000, processingSlots: 2 } as const;
export const CODE_TEXT_FORMATS = ['py', 'ts', 'js', 'tsx', 'jsx', 'css', 'sql', 'yaml', 'yml'] as const;
export const isCodeTextFormat = (format: string): format is typeof CODE_TEXT_FORMATS[number] => CODE_TEXT_FORMATS.some(item => item === format);
export const FILE_FORMATS = ['pdf', 'docx', 'pptx', 'xlsx', 'csv', 'txt', 'md', 'json', 'html', 'rtf', 'odt', 'ods', 'odp', ...CODE_TEXT_FORMATS] as const;
export type FileFormat = typeof FILE_FORMATS[number];
export const TEXT_PREVIEW_FORMATS = ['txt', 'md', 'csv', 'json', ...CODE_TEXT_FORMATS] as const;
export const supportsTextPreview = (name: string) => TEXT_PREVIEW_FORMATS.some(format => format === fileFormat(name));
export const FILE_ACCEPT = FILE_FORMATS.map(format => `.${format}`).join(',');
export const fileFormat = (name: string): FileFormat | undefined => {
  const extension = name.split('.').at(-1)?.toLowerCase();
  return FILE_FORMATS.find(format => format === extension);
};
export function safeFileName(name: string): string {
  const leaf = name.split(/[\\/]/).at(-1)!.toWellFormed().replace(/[\p{Cc}\p{Cf}<>:"|?*]/gu, '_').replace(/[. ]+$/g, '');
  const extension = /\.[a-z0-9]{1,10}$/i.exec(leaf)?.[0] ?? '';
  const clean = Array.from(extension ? leaf.slice(0, -extension.length) : leaf).slice(0, 120 - extension.length).join('') + extension;
  return clean && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(clean) ? clean : 'document';
}
export const FILE_MEDIA: Record<FileFormat, string> = {
  pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', csv: 'text/csv', txt: 'text/plain',
  md: 'text/markdown', json: 'application/json', html: 'text/html', rtf: 'application/rtf',
  odt: 'application/vnd.oasis.opendocument.text', ods: 'application/vnd.oasis.opendocument.spreadsheet', odp: 'application/vnd.oasis.opendocument.presentation',
  py: 'text/plain', ts: 'text/plain', js: 'text/plain', tsx: 'text/plain', jsx: 'text/plain',
  css: 'text/plain', sql: 'text/plain', yaml: 'text/plain', yml: 'text/plain',
};
export interface ExtractedFile {
  name: string; format: FileFormat; text: string;
  sections: { label: string; start: number; end: number }[];
  warnings: string[]; status: 'extracted' | 'partial' | 'no-text';
}
/** Read-only UI text, not an original-layout document renderer. */
export type FileTextPreview = Pick<ExtractedFile, 'text' | 'status'>;
