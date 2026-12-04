import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Files, FolderOpen, Code, Table, FileText, Database, GitBranch, Image, Download, ChevronRight, ChevronDown, Copy, Check } from 'lucide-react';
import { OutputFile } from '../../types';
import { Button, IconButton } from '@/components/ui/button';
import { useCopy } from '../../hooks/useCopy';
import { call } from '../../services/api/backend';
import { useBackendValue } from '../../hooks/useBackendValue';
import { formatSize } from '../../utils/fileList';
import { isDesktopTauri } from '../../utils/platform';
import { saveFileInBackground, saveFolder } from '../../utils/saveFile';
import { toast } from '../../services/notify';

interface GeneratedFilesSectionProps {
  outputFiles: OutputFile[];
}

export function GeneratedFilesSection({ outputFiles }: GeneratedFilesSectionProps) {
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [expandedFile, setExpandedFile] = useState<string | null>(null);
  const [copiedFile, setCopiedFile] = useState<string | null>(null);
  const { copy } = useCopy();

  if (!outputFiles || outputFiles.length === 0) {
    return (
      <div className="text-center py-12 text-gray-500">
        <Files className="w-12 h-12 mx-auto mb-4 text-gray-300" />
        <p>No output files generated</p>
      </div>
    );
  }

  const categories = ['all', ...Array.from(new Set(outputFiles.map(f => f.category)))];
  const filteredFiles = selectedCategory === 'all'
    ? outputFiles
    : outputFiles.filter(f => f.category === selectedCategory);

  const getMimeType = (type: string) => {
    const mimeTypes: Record<string, string> = {
      json: 'application/json',
      csv: 'text/csv',
      markdown: 'text/markdown',
      sql: 'application/sql',
      mermaid: 'text/plain',
      svg: 'image/svg+xml'
    };
    return mimeTypes[type] || 'text/plain';
  };

  const downloadFile = async (file: OutputFile) => {
    saveFileInBackground(file.name, await fileText(file), getMimeType(file.type));
  };

  const exportAllToFolder = () => {
    const items = filteredFiles.map(f => ({ name: f.name, type: f.type, content: f.content }));
    saveFolder(items).catch(err => {
      console.error('Folder export failed:', err);
      toast('error', 'Could not export files to folder.');
    });
  };

  const getFileIcon = (type: string) => {
    switch (type) {
      case 'json': return <Code className="w-4 h-4" />;
      case 'csv': return <Table className="w-4 h-4" />;
      case 'markdown': return <FileText className="w-4 h-4" />;
      case 'sql': return <Database className="w-4 h-4" />;
      case 'mermaid': return <GitBranch className="w-4 h-4" />;
      case 'svg': return <Image className="w-4 h-4" />;
      default: return <FileText className="w-4 h-4" />;
    }
  };

  const formatFileSize = (size?: number) => formatSize(size ?? 0);

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-lg border border-gray-200 p-6">
        <div className="mb-4 flex items-center justify-between gap-2">
          <h4 className="text-base font-semibold text-gray-900 flex items-center gap-2">
            <FolderOpen className="w-5 h-5" />
            Generated Files ({outputFiles.length})
          </h4>
          {isDesktopTauri() && (
            <Button size="sm" variant="secondary" onClick={exportAllToFolder}>
              <Download className="w-4 h-4" />
              Export all to folder
            </Button>
          )}
        </div>

        <div className="mb-4 flex gap-2 overflow-x-auto pb-1 pr-8 [mask-image:linear-gradient(to_right,black_calc(100%-2.5rem),transparent)] [scrollbar-width:thin]" role="group" aria-label="Filter by category">
          {categories.map(category => (
            <Button
              key={category}
              size="sm"
              className="shrink-0"
              variant={selectedCategory === category ? 'primary' : 'secondary'}
              aria-pressed={selectedCategory === category}
              onClick={() => setSelectedCategory(category)}
            >
              {category === 'all' ? 'All files' : category}
              <span className="text-xs">
                {category === 'all' ? outputFiles.length : outputFiles.filter(f => f.category === category).length}
              </span>
            </Button>
          ))}
        </div>

        <div className="space-y-3">
          {filteredFiles.map((file, index) => (
            <div key={index} className="border border-gray-200 rounded-lg overflow-hidden">
              <div className="p-4 hover:bg-gray-50">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="p-2 bg-gray-100 rounded-lg">
                      {getFileIcon(file.type)}
                    </div>
                    <div>
                      <h5 className="font-medium text-gray-900">{file.name}</h5>
                      <p className="text-sm text-gray-500">{(file as any).description || file.category}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="shrink-0 whitespace-nowrap text-right text-sm text-gray-500">
                      <div>{file.type.toUpperCase()}</div>
                      <div>{formatFileSize(typeof file.content === 'string' ? file.content.length : 100)}</div>
                    </div>
                    <div className="flex gap-2">
                      <IconButton
                        variant="ghost"
                        size="icon-sm"
                        label={expandedFile === file.name ? `Hide preview of ${file.name}` : `Preview ${file.name}`}
                        aria-expanded={expandedFile === file.name}
                        icon={expandedFile === file.name ? <ChevronDown /> : <ChevronRight />}
                        onClick={() => setExpandedFile(expandedFile === file.name ? null : file.name)}
                      />
                      <IconButton
                        size="icon-sm"
                        label={`Download ${file.name}`}
                        icon={<Download />}
                        onClick={() => void downloadFile(file)}
                      />
                    </div>
                  </div>
                </div>
              </div>

              <AnimatePresence>
                {expandedFile === file.name && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    className="border-t border-gray-200 bg-gray-50"
                  >
                    <div className="p-4">
                      {/* Same fixed One Dark palette as the SQL viewer (CodeViewer): it reads as code in both themes. The
                          gray-* scale is remapped in dark mode, so it would turn this panel white there. */}
                      <div className="overflow-hidden rounded-lg bg-[#282c34]">
                        <div className="flex items-center justify-between border-b border-[#3e4451] bg-[#21252b] px-4 py-2">
                          <span className="font-mono text-sm text-[#abb2bf]">{file.name}</span>
                          <IconButton
                            variant="ghost"
                            size="icon-sm"
                            className="text-[#abb2bf] hover:bg-[#3e4451] hover:text-[#e6e6e6]"
                            label={copiedFile === file.name ? `Copied ${file.name}` : `Copy ${file.name}`}
                            icon={copiedFile === file.name ? <Check /> : <Copy />}
                            onClick={() => {
                              void fileText(file).then(copy);
                              setCopiedFile(file.name);
                              setTimeout(() => setCopiedFile(c => (c === file.name ? null : c)), 1600);
                            }}
                          />
                        </div>
                        <div className="p-4 max-h-64 overflow-y-auto">
                          <FilePreview file={file} />
                        </div>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** A generated file's text; CSV rows are written by the engine (`ddl.rowsToCsv`). */
function fileText(file: OutputFile): Promise<string> {
  if (typeof file.content === 'string') return Promise.resolve(file.content);
  if (file.type === 'csv' && Array.isArray(file.content)) return call<string>('ddl.rowsToCsv', file.content);
  return Promise.resolve(JSON.stringify(file.content, null, 2));
}

/** The first 1000 characters of a file. */
function FilePreview({ file }: { file: OutputFile }) {
  const rows = typeof file.content !== 'string' && file.type === 'csv' && Array.isArray(file.content);
  const csv = useBackendValue<string>('ddl.rowsToCsv', rows ? file.content : []);
  const text = typeof file.content === 'string' ? file.content : rows ? csv : JSON.stringify(file.content, null, 2);
  return (
    <pre className="whitespace-pre-wrap font-mono text-[13px] text-[#abb2bf]">
      {text === undefined ? 'Loading…' : text.substring(0, 1000) + (text.length > 1000 ? '\n...\n[Content truncated]' : '')}
    </pre>
  );
}
