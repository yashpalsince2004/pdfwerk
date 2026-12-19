export const categories = {
  all: ['Alle Tools', 'All tools'],
  organize: ['PDF organisieren', 'Organize PDF'],
  optimize: ['PDF optimieren', 'Optimize PDF'],
  convert: ['Konvertieren', 'Convert'],
  edit: ['Bearbeiten', 'Edit'],
} as const;

type Translation = [slug: string, title: string, description: string, instruction: string];
export type Language = 'de' | 'en';
export type Tool = {
  id: string;
  category: Exclude<keyof typeof categories, 'all'>;
  de: Translation;
  en: Translation;
};

export const tools: Tool[] = [
  {
    id: 'merge',
    category: 'organize',
    de: [
      'pdf-zusammenfuegen',
      'PDF zusammenfügen',
      'Mehrere PDFs zu einer Datei verbinden.',
      'Wähle mindestens zwei PDFs und lege die Reihenfolge der Dateien fest.',
    ],
    en: [
      'merge-pdf',
      'Merge PDF',
      'Combine multiple PDFs into one file.',
      'Select two or more PDFs, then choose the order of the files.',
    ],
  },
  {
    id: 'split',
    category: 'organize',
    de: [
      'pdf-teilen',
      'PDF teilen',
      'Eine PDF in Bereiche oder einzelne Seiten aufteilen.',
      'Wähle Seitenbereiche (von–bis), feste Intervalle oder einzelne Seiten und lege fest, ob du ein ZIP-Archiv oder eine verbundene PDF herunterlädst.',
    ],
    en: [
      'split-pdf',
      'Split PDF',
      'Split a PDF by page ranges or into separate pages.',
      'Choose page ranges (from–to), fixed intervals, or individual pages, then download as a ZIP archive or a single merged PDF.',
    ],
  },
  {
    id: 'organize',
    category: 'organize',
    de: [
      'pdf-organisieren',
      'PDF organisieren',
      'Seiten neu anordnen oder entfernen.',
      'Ordne die Seiten per Drag-and-drop oder mit den Pfeilen neu an und entferne Seiten, die du nicht brauchst. Die Zahlen zeigen die ursprünglichen Seiten an.',
    ],
    en: [
      'organize-pdf',
      'Organize PDF',
      'Reorder or remove pages in a PDF.',
      'Drag and drop pages or use the arrows to reorder them, and remove any you don’t need. The numbers refer to the original pages.',
    ],
  },
  {
    id: 'nup',
    category: 'organize',
    de: [
      'seiten-pro-blatt',
      'Seiten pro Blatt',
      'Mehrere PDF-Seiten auf einem Blatt anordnen.',
      'Wähle, wie viele Seiten auf einem Blatt erscheinen. PDFWerk erstellt daraus eine neue PDF zum Drucken.',
    ],
    en: [
      'pages-per-sheet',
      'Pages per sheet',
      'Arrange multiple PDF pages on one sheet.',
      'Choose how many pages appear on each sheet. PDFWerk creates a new PDF ready for printing.',
    ],
  },
  {
    id: 'crop',
    category: 'organize',
    de: [
      'pdf-zuschneiden',
      'PDF zuschneiden & skalieren',
      'Schneide Seiten einzeln zu oder ändere die Größe der gesamten PDF.',
      'Ziehe die acht Zuschneidepunkte oder gib für jede Seite Ränder ein. Übernimm den Zuschnitt auf alle Seiten und lade anschließend die zugeschnittene PDF herunter.',
    ],
    en: [
      'crop-pdf',
      'Crop & resize PDF',
      'Crop pages individually or resize the whole PDF.',
      'Drag the eight crop handles or enter margins for each page. Apply the crop to all pages when you are done, then download the cropped PDF.',
    ],
  },
  {
    id: 'compress',
    category: 'optimize',
    de: [
      'pdf-komprimieren',
      'PDF komprimieren',
      'Die Dateigröße deiner PDF reduzieren.',
      'Wähle eine von drei Kompressionsstufen und vergleiche die Dateigröße vor und nach der Kompression.',
    ],
    en: [
      'compress-pdf',
      'Compress PDF',
      'Reduce the file size of your PDF.',
      'Choose from three compression levels and compare the original and compressed file sizes.',
    ],
  },
  {
    id: 'repair',
    category: 'optimize',
    de: [
      'pdf-reparieren',
      'PDF reparieren',
      'Beschädigte PDF-Strukturen neu aufbauen.',
      'PDFWerk erstellt eine neue Kopie aus lesbaren PDF-Daten. Fehlende Inhalte können nicht wiederhergestellt werden. Prüfe alle Seiten vor dem Speichern.',
    ],
    en: [
      'repair-pdf',
      'Repair PDF',
      'Rebuild the structure of a damaged PDF.',
      'PDFWerk rebuilds a copy from readable PDF data. Missing content cannot be recovered. Check each page of the result.',
    ],
  },
  {
    id: 'ocr',
    category: 'optimize',
    de: [
      'ocr-pdf',
      'OCR PDF',
      'Gescannte PDFs durchsuchbar machen.',
      'Wähle die Sprache des Scans. Die Texterkennung ergänzt deine PDF um eine durchsuchbare Textebene.',
    ],
    en: [
      'ocr-pdf',
      'OCR PDF',
      'Make scanned PDFs searchable.',
      'Choose the language of your scan. OCR adds a searchable text layer to your PDF.',
    ],
  },
  {
    id: 'text',
    category: 'edit',
    de: [
      'pdf-bearbeiten',
      'PDF bearbeiten',
      'Text und Notizen in deine PDF einfügen.',
      'Gib eine Textzeile ein und tippe auf die Vorschau, um sie zu platzieren.',
    ],
    en: [
      'edit-pdf',
      'Edit PDF',
      'Add text and notes to your PDF.',
      'Enter a line of text and tap the preview to place it on the page.',
    ],
  },
  {
    id: 'tojpg',
    category: 'convert',
    de: [
      'pdf-in-jpg',
      'PDF in JPG',
      'PDF-Seiten als JPG-Bilder speichern.',
      'Wandle jede Seite in ein JPG um. Bei mehreren Seiten erhältst du ein ZIP-Archiv.',
    ],
    en: [
      'pdf-to-jpg',
      'PDF to JPG',
      'Save PDF pages as JPG images.',
      'Convert each page to a JPG. Multiple pages are bundled into one ZIP file.',
    ],
  },
  {
    id: 'fromjpg',
    category: 'convert',
    de: [
      'jpg-in-pdf',
      'JPG in PDF',
      'Bilder in ein PDF-Dokument umwandeln.',
      'Füge JPG- oder PNG-Bilder hinzu. Jedes Bild erhält eine eigene Seite in deiner PDF.',
    ],
    en: [
      'jpg-to-pdf',
      'JPG to PDF',
      'Turn images into a PDF document.',
      'Add JPG or PNG images. Each image becomes a separate page in your PDF.',
    ],
  },
{
  "id": "fromword",
  "category": "convert",
  "de": [
    "word-in-pdf",
    "Word in PDF",
    "DOCX-Dateien als PDF speichern.",
    "Wähle eine DOCX-Datei. Prüfe die Vorschau für Absätze, Tabellen und eingebettete Bilder und wähle im Druckdialog „Als PDF speichern“."
  ],
  "en": [
    "word-to-pdf",
    "Word to PDF",
    "Save DOCX files as PDF.",
    "Choose a DOCX file. Preview paragraphs, tables and embedded images, then select “Save as PDF” in the print dialog."
  ]
},
{
  "id": "frompowerpoint",
  "category": "convert",
  "de": [
    "powerpoint-in-pdf",
    "PowerPoint in PDF",
    "PPTX-Dateien als PDF speichern.",
    "Wähle eine PPTX-Datei. Prüfe die Vorschau für Folien mit Text und Bildern und wähle im Druckdialog „Als PDF speichern“."
  ],
  "en": [
    "powerpoint-to-pdf",
    "PowerPoint to PDF",
    "Save PPTX files as PDF.",
    "Choose a PPTX file. Preview slides with text and images, then select “Save as PDF” in the print dialog."
  ]
},
{
  "id": "fromexcel",
  "category": "convert",
  "de": [
    "excel-in-pdf",
    "Excel in PDF",
    "XLSX-Dateien als PDF speichern.",
    "Wähle eine XLSX-Datei. Prüfe die Vorschau für sichtbare Tabellenblätter und gespeicherte Zellwerte und wähle im Druckdialog „Als PDF speichern“."
  ],
  "en": [
    "excel-to-pdf",
    "Excel to PDF",
    "Save XLSX files as PDF.",
    "Choose a XLSX file. Preview visible worksheets and saved cell values, then select “Save as PDF” in the print dialog."
  ]
},
{
  "id": "fromhtml",
  "category": "convert",
  "de": [
    "html-in-pdf",
    "HTML in PDF",
    "HTML-Dateien als PDF speichern.",
    "Wähle eine HTML-Datei. Prüfe die Vorschau für Text, Tabellen und eingebettete Bilder und wähle im Druckdialog „Als PDF speichern“."
  ],
  "en": [
    "html-to-pdf",
    "HTML to PDF",
    "Save HTML files as PDF.",
    "Choose a HTML file. Preview text, tables and embedded images, then select “Save as PDF” in the print dialog."
  ]
},
  {
    id: 'toword',
    category: 'convert',
    de: [
      'pdf-in-word',
      'PDF in Word',
      'PDF-Inhalte als DOCX speichern.',
      'Wandle auslesbaren PDF-Text in ein bearbeitbares Word-Dokument um. Gescannte PDFs benötigen zuerst OCR.',
    ],
    en: [
      'pdf-to-word',
      'PDF to Word',
      'Save PDF content as DOCX.',
      'Turn selectable PDF text into an editable Word document. Scanned PDFs need OCR first.',
    ],
  },
  {
    id: 'topowerpoint',
    category: 'convert',
    de: [
      'pdf-in-powerpoint',
      'PDF in PowerPoint',
      'PDF-Seiten als PPTX-Folien speichern.',
      'Erstelle aus jeder PDF-Seite eine Folie mit dem auslesbaren Text. Scans benötigen zuerst OCR.',
    ],
    en: [
      'pdf-to-powerpoint',
      'PDF to PowerPoint',
      'Save PDF pages as PPTX slides.',
      'Create one slide per PDF page from selectable text. Scanned pages need OCR first.',
    ],
  },
  {
    id: 'toexcel',
    category: 'convert',
    de: [
      'pdf-in-excel',
      'PDF in Excel',
      'PDF-Text als XLSX-Tabelle speichern.',
      'Schreibe den auslesbaren Text jeder Seite zeilenweise in eine Tabelle. Scans benötigen zuerst OCR.',
    ],
    en: [
      'pdf-to-excel',
      'PDF to Excel',
      'Save PDF text as an XLSX spreadsheet.',
      'Write the selectable text of each page into rows. Scanned pages need OCR first.',
    ],
  },
  {
    id: 'topdfa',
    category: 'convert',
    de: [
      'pdf-in-pdfa',
      'PDF in PDF/A',
      'PDF als archivfähige PDF/A-2b speichern.',
      'Alle Seiten werden als Bilder mit sRGB-Farbprofil eingebettet. Der Text bleibt dabei nicht durchsuchbar.',
    ],
    en: [
      'pdf-to-pdfa',
      'PDF to PDF/A',
      'Save a PDF as archival PDF/A-2b.',
      'All pages are embedded as images with an sRGB colour profile. Text will not remain searchable.',
    ],
  },
  {
    id: 'protect',
    category: 'edit',
    de: [
      'pdf-schuetzen',
      'PDF schützen',
      'Deine PDF mit einem Passwort verschlüsseln.',
      'Lege ein Passwort fest, das zum Öffnen deiner PDF benötigt wird.',
    ],
    en: [
      'protect-pdf',
      'Protect PDF',
      'Encrypt a PDF with a password.',
      'Set a password to protect your PDF file.',
    ],
  },
  {
    id: 'sign',
    category: 'edit',
    de: [
      'pdf-unterschreiben',
      'PDF unterschreiben',
      'Eine oder mehrere Seiten unterschreiben.',
      'Zeichne bis zu drei Unterschriften mit der Maus oder dem Finger und verwende sie auf beliebig vielen Seiten. Es wird kein digitales Zertifikat erstellt.',
    ],
    en: [
      'sign-pdf',
      'Sign PDF',
      'Add signatures to one or more pages.',
      'Draw up to three signatures with your mouse or finger and reuse them on any number of pages. This does not create a digital certificate.',
    ],
  },
  {
    id: 'rotate',
    category: 'edit',
    de: [
      'pdf-drehen',
      'PDF drehen',
      'Einzelne oder alle PDF-Seiten drehen.',
      'Wähle einen Drehwinkel im Uhrzeigersinn und gib die gewünschten Seiten an.',
    ],
    en: [
      'rotate-pdf',
      'Rotate PDF',
      'Rotate individual pages or the entire PDF.',
      'Choose a clockwise angle and enter the pages to rotate.',
    ],
  },
  {
    id: 'extract',
    category: 'edit',
    de: [
      'pdf-seiten-extrahieren',
      'Seiten extrahieren',
      'Ausgewählte Seiten als neue PDF speichern.',
      'Gib Seitenzahlen oder Bereiche in der Reihenfolge an, in der sie in der neuen PDF erscheinen sollen.',
    ],
    en: [
      'extract-pages',
      'Extract pages',
      'Save selected pages as a new PDF.',
      'Enter page numbers or ranges in the order you want them to appear in the new PDF.',
    ],
  },
  {
    id: 'delete',
    category: 'edit',
    de: [
      'pdf-seiten-loeschen',
      'Seiten löschen',
      'Unnötige Seiten aus deiner PDF entfernen.',
      'Gib die Seiten an, die entfernt werden sollen. Deine Originaldatei bleibt erhalten.',
    ],
    en: [
      'delete-pages',
      'Delete pages',
      'Remove unwanted pages from your PDF.',
      'Enter the pages to remove. Your original file stays unchanged.',
    ],
  },
  {
    id: 'numbers',
    category: 'edit',
    de: [
      'pdf-seitenzahlen',
      'Seiten nummerieren',
      'Seitenzahlen in deine PDF einfügen.',
      'Nummeriere alle Seiten ab 1. Die Seitenzahl erscheint mittig am unteren Rand.',
    ],
    en: [
      'page-numbers',
      'Number pages',
      'Add page numbers to your PDF.',
      'Number all pages starting at 1. Each number appears at the bottom center.',
    ],
  },
  {
    id: 'watermark',
    category: 'edit',
    de: [
      'pdf-wasserzeichen',
      'Wasserzeichen',
      'Deine PDF mit einem Wasserzeichen versehen.',
      'Füge auf jeder Seite einen halbtransparenten Schriftzug in der Mitte ein.',
    ],
    en: [
      'watermark-pdf',
      'Watermark PDF',
      'Mark your PDF with a text watermark.',
      'Place a translucent text watermark in the center of every page.',
    ],
  },
];

export function href(lang: Language, tool?: Tool) {
  return (lang === 'de' ? '/' : '/en/') + (tool ? tool[lang][0] + '/' : '');
}
