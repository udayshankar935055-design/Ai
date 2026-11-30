import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { TaskInput, useDiscipline } from '../context/DisciplineContext';
import {
  CsvColumnMapping,
  ParsedCsvDocument,
  SAMPLE_CSV_TEMPLATE,
  autoDetectCsvColumns,
  buildCsvPreviewRows,
  downloadTimetableCsvTemplate,
  parseCsvText,
} from '../utils/csvScheduleImport';

interface CsvImportModalProps {
  open: boolean;
  onClose: () => void;
  onImported: (count: number) => void;
}

const MAPPING_FIELDS: Array<{
  key: keyof CsvColumnMapping;
  label: string;
  required?: boolean;
}> = [
  { key: 'title', label: 'Task Name (name)', required: true },
  { key: 'category', label: 'Category' },
  { key: 'startTime', label: 'Start Time', required: true },
  { key: 'endTime', label: 'End Time', required: true },
  { key: 'days', label: 'Days' },
  { key: 'description', label: 'Description / Room' },
  { key: 'repeatOption', label: 'Repeat Mode' },
  { key: 'specificDate', label: 'Specific Date' },
  { key: 'reminderEnabled', label: 'Reminders' },
  { key: 'color', label: 'Color' },
];

export const CsvImportModal: React.FC<CsvImportModalProps> = ({
  open,
  onClose,
  onImported,
}) => {
  const { tasks, bulkAddTasks } = useDiscipline();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [fileName, setFileName] = useState<string>('');
  const [pasteMode, setPasteMode] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [parsedDoc, setParsedDoc] = useState<ParsedCsvDocument | null>(null);
  const [mapping, setMapping] = useState<CsvColumnMapping | null>(null);
  const [excludedRows, setExcludedRows] = useState<Set<number>>(new Set());
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState('');
  const [importing, setImporting] = useState(false);

  const previewRows = useMemo(() => {
    if (!parsedDoc || !mapping) return [];
    return buildCsvPreviewRows(parsedDoc.rows, mapping, tasks);
  }, [mapping, parsedDoc, tasks]);

  const counts = useMemo(() => {
    let ready = 0;
    let conflict = 0;
    let invalid = 0;
    let selected = 0;
    for (const row of previewRows) {
      if (row.status === 'ready') {
        ready += 1;
        if (!excludedRows.has(row.rowIndex)) selected += 1;
      } else if (row.status === 'conflict') {
        conflict += 1;
      } else {
        invalid += 1;
      }
    }
    return { ready, conflict, invalid, selected };
  }, [excludedRows, previewRows]);

  if (!open) return null;

  const resetState = () => {
    setFileName('');
    setPasteMode(false);
    setPasteText('');
    setParsedDoc(null);
    setMapping(null);
    setExcludedRows(new Set());
    setError('');
  };

  const handleClose = () => {
    if (importing) return;
    resetState();
    onClose();
  };

  const loadCsvString = (raw: string, sourceLabel: string) => {
    setError('');
    const doc = parseCsvText(raw);
    if (doc.headers.length === 0 || doc.rows.length === 0) {
      setError(
        'The CSV needs a header row and at least one schedule row. Download the sample template to inspect the expected format.'
      );
      return;
    }
    setFileName(sourceLabel);
    setParsedDoc(doc);
    setMapping(autoDetectCsvColumns(doc.headers));
    setExcludedRows(new Set());
  };

  const handleFileSelected = async (file: File) => {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setError('CSV file is too large (maximum 2 MB).');
      return;
    }
    try {
      const text = await file.text();
      loadCsvString(text, file.name);
    } catch {
      setError('Unable to read this file. Please ensure it is a UTF-8 CSV file.');
    }
  };

  const handleDownloadTemplate = () => {
    downloadTimetableCsvTemplate();
  };

  const handleMappingChange = (field: keyof CsvColumnMapping, value: string) => {
    if (!mapping) return;
    setMapping({
      ...mapping,
      [field]: value === '' ? null : Number(value),
    });
    setExcludedRows(new Set());
  };

  const toggleRowSelection = (rowIndex: number) => {
    setExcludedRows((prev) => {
      const next = new Set(prev);
      if (next.has(rowIndex)) next.delete(rowIndex);
      else next.add(rowIndex);
      return next;
    });
  };

  const handleImport = async () => {
    if (!mapping || mapping.title === null || mapping.startTime === null || mapping.endTime === null) {
      setError('Map Task Name, Start Time, and End Time columns before importing.');
      return;
    }

    const readyInputs: TaskInput[] = previewRows
      .filter(
        (r): r is typeof r & { taskInput: TaskInput } =>
          r.status === 'ready' && r.taskInput !== null && !excludedRows.has(r.rowIndex)
      )
      .map((r) => r.taskInput);

    if (readyInputs.length === 0) {
      setError('Select at least one valid, non-conflicting row to import.');
      return;
    }

    setError('');
    setImporting(true);
    try {
      const importedCount = await bulkAddTasks(readyInputs);
      resetState();
      onImported(importedCount);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to import CSV schedule.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="csv-import-title"
    >
      <div className="w-full max-w-4xl max-h-[92vh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#0D1428] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="csv-import-title"
                className="text-base sm:text-lg font-bold font-display text-slate-900 dark:text-white truncate"
              >
                Import Timetable from CSV
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Bulk-upload class or work schedules mapped directly to your Timetable tasks
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-indigo-500/40 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-indigo-500" />
              <span className="hidden sm:inline">Sample CSV</span>
              <span className="sm:hidden">Template</span>
            </button>
            <button
              type="button"
              onClick={handleClose}
              aria-label="Close CSV import modal"
              className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 overflow-y-auto flex-1">
          {error && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-xs text-rose-600 dark:text-rose-300 leading-relaxed">
              {error}
            </div>
          )}

          {!parsedDoc ? (
            <div className="space-y-4">
              {/* Mode Toggle */}
              <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 w-fit">
                <button
                  type="button"
                  onClick={() => setPasteMode(false)}
                  className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    !pasteMode
                      ? 'bg-white dark:bg-indigo-600 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Upload CSV File
                </button>
                <button
                  type="button"
                  onClick={() => setPasteMode(true)}
                  className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    pasteMode
                      ? 'bg-white dark:bg-indigo-600 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Paste CSV Text
                </button>
              </div>

              {!pasteMode ? (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragActive(true);
                  }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragActive(false);
                    const file = e.dataTransfer.files?.[0];
                    if (file) void handleFileSelected(file);
                  }}
                  className={`rounded-2xl border-2 border-dashed p-8 text-center space-y-4 transition-colors ${
                    dragActive
                      ? 'border-indigo-500 bg-indigo-500/10'
                      : 'border-slate-300 dark:border-slate-700/80 bg-slate-50/60 dark:bg-slate-900/40'
                  }`}
                >
                  <div className="w-12 h-12 rounded-2xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-500 mx-auto">
                    <Upload className="w-6 h-6" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      Drop your class or work schedule CSV here
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                      Supports 24-hour or 12-hour times (e.g. 09:00 or 9:00 AM), day codes (Mon, Wed, Fri, MWF, Weekdays, Daily), categories, and room notes.
                    </p>
                  </div>
                  <div className="flex items-center justify-center gap-3 flex-wrap">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".csv,text/csv"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handleFileSelected(file);
                        e.target.value = '';
                      }}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="min-h-[44px] px-5 rounded-xl bg-gradient-to-r from-indigo-600 via-violet-600 to-blue-600 text-white text-xs font-semibold inline-flex items-center gap-2 hover:opacity-95 transition-opacity cursor-pointer"
                    >
                      <Upload className="w-4 h-4" />
                      Choose CSV File
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <textarea
                    rows={7}
                    value={pasteText}
                    onChange={(e) => setPasteText(e.target.value)}
                    placeholder={`name,category,startTime,endTime,days\nAlgorithms Lecture,Study,09:00,10:30,"Mon, Wed, Fri"\nEvening Shift,Deep Work,14:00,18:00,weekdays`}
                    className="w-full rounded-xl bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 p-3.5 text-xs font-mono text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
                  />
                  <div className="flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setPasteText(SAMPLE_CSV_TEMPLATE)}
                      className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                    >
                      Insert sample schedule CSV
                    </button>
                    <button
                      type="button"
                      onClick={() => loadCsvString(pasteText, 'Pasted CSV')}
                      disabled={!pasteText.trim()}
                      className="min-h-[42px] px-4 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      Parse Schedule
                    </button>
                  </div>
                </div>
              )}

              {/* Schema Reference */}
              <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800/80 p-4 space-y-1.5">
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  CSV Columns &amp; Task Mapping
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Primary columns: <span className="font-mono text-slate-700 dark:text-slate-300">name</span>,{' '}
                  <span className="font-mono text-slate-700 dark:text-slate-300">category</span>,{' '}
                  <span className="font-mono text-slate-700 dark:text-slate-300">startTime</span>,{' '}
                  <span className="font-mono text-slate-700 dark:text-slate-300">endTime</span>, and{' '}
                  <span className="font-mono text-slate-700 dark:text-slate-300">days</span> (e.g. Mon, Wed, Fri, MWF, weekdays, daily, or 1,3,5). Optional:{' '}
                  <span className="font-mono text-slate-700 dark:text-slate-300">description</span>,{' '}
                  <span className="font-mono text-slate-700 dark:text-slate-300">reminderEnabled</span>,{' '}
                  <span className="font-mono text-slate-700 dark:text-slate-300">color</span>.
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {/* File Info & Reset */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
                <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 tabular-nums flex-wrap">
                  <span className="font-semibold text-slate-900 dark:text-white">{fileName}</span>
                  <span aria-hidden="true">·</span>
                  <span>{parsedDoc.rows.length} rows detected</span>
                  <span aria-hidden="true">·</span>
                  <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                    {counts.ready} ready
                  </span>
                  {counts.conflict > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-amber-600 dark:text-amber-400 font-medium">
                        {counts.conflict} conflicts skipped
                      </span>
                    </>
                  )}
                  {counts.invalid > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-rose-600 dark:text-rose-400 font-medium">
                        {counts.invalid} invalid
                      </span>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  onClick={resetState}
                  className="min-h-[36px] px-3 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white self-start sm:self-auto cursor-pointer"
                >
                  Choose Another File
                </button>
              </div>

              {/* Column Mapping Grid */}
              {mapping && (
                <div className="space-y-2.5">
                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Column Mapping
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                    {MAPPING_FIELDS.map((field) => (
                      <div key={field.key}>
                        <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1 truncate">
                          {field.label}
                          {field.required ? ' *' : ''}
                        </label>
                        <select
                          value={mapping[field.key] === null ? '' : String(mapping[field.key])}
                          onChange={(e) => handleMappingChange(field.key, e.target.value)}
                          className="w-full min-h-[38px] rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-2.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                        >
                          <option value="">
                            {field.required ? 'Select column...' : 'Not mapped (default)'}
                          </option>
                          {parsedDoc.headers.map((header, idx) => (
                            <option key={`${field.key}_${idx}`} value={String(idx)}>
                              {header}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Preview Table */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="max-h-72 overflow-y-auto overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-900/90 sticky top-0 z-10 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                      <tr>
                        <th className="py-2.5 px-3 font-semibold w-10">Import</th>
                        <th className="py-2.5 px-3 font-semibold">Task</th>
                        <th className="py-2.5 px-3 font-semibold">Category</th>
                        <th className="py-2.5 px-3 font-semibold">Time</th>
                        <th className="py-2.5 px-3 font-semibold">Schedule</th>
                        <th className="py-2.5 px-3 font-semibold">Validation</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {previewRows.map((row) => {
                        const isReady = row.status === 'ready';
                        const isChecked = isReady && !excludedRows.has(row.rowIndex);
                        return (
                          <tr
                            key={row.rowIndex}
                            className={`transition-colors ${
                              isReady
                                ? 'hover:bg-slate-50/70 dark:hover:bg-slate-900/50'
                                : 'bg-slate-50/40 dark:bg-slate-900/30 opacity-85'
                            }`}
                          >
                            <td className="py-2.5 px-3">
                              <input
                                type="checkbox"
                                disabled={!isReady}
                                checked={isChecked}
                                onChange={() => toggleRowSelection(row.rowIndex)}
                                aria-label={`Include row ${row.rowIndex}: ${row.titlePreview}`}
                                className="w-4 h-4 accent-indigo-600 rounded cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                              />
                            </td>
                            <td className="py-2.5 px-3 font-medium text-slate-900 dark:text-white max-w-[200px] truncate">
                              {row.titlePreview}
                            </td>
                            <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                              {row.categoryPreview}
                            </td>
                            <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {row.timePreview}
                            </td>
                            <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                              {row.schedulePreview}
                            </td>
                            <td className="py-2.5 px-3 min-w-[210px]">
                              {row.status === 'ready' && (
                                <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-medium">
                                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                  <span>{row.message}</span>
                                </span>
                              )}
                              {row.status === 'conflict' && (
                                <span className="inline-flex items-center gap-1.5 text-amber-600 dark:text-amber-400 font-medium">
                                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                  <span>{row.message}</span>
                                </span>
                              )}
                              {row.status === 'invalid' && (
                                <span className="inline-flex items-center gap-1.5 text-rose-600 dark:text-rose-400 font-medium">
                                  <XCircle className="w-3.5 h-3.5 shrink-0" />
                                  <span>{row.message}</span>
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-3 shrink-0">
          <button
            type="button"
            onClick={handleClose}
            disabled={importing}
            className="min-h-[44px] px-5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-sm font-semibold hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer"
          >
            Cancel
          </button>
          {parsedDoc && (
            <button
              type="button"
              onClick={() => void handleImport()}
              disabled={importing || counts.selected === 0}
              className="min-h-[44px] px-5 rounded-xl bg-gradient-to-r from-indigo-600 via-violet-600 to-blue-600 text-white text-sm font-semibold hover:opacity-95 transition-opacity disabled:opacity-50 cursor-pointer"
            >
              {importing
                ? 'Importing...'
                : `Import ${counts.selected} ${counts.selected === 1 ? 'Task' : 'Tasks'}`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
