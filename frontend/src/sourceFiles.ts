import type { Source } from './brief';
import { UiError } from './i18n';

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const FILE_KINDS = { pdf: 'pdf', docx: 'docx', eml: 'email', txt: 'text' } as const;

class FileReadError extends UiError {}

async function pdfText(file: File): Promise<string> {
  const [pdf, worker] = await Promise.all([
    import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  pdf.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdf.getDocument({ data: await file.arrayBuffer(), verbosity: 0, stopAtErrors: true });
  try {
    const document = await task.promise;
    const pages: string[] = [];
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number);
      const content = await page.getTextContent({ disableNormalization: true });
      pages.push(content.items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : '') : '').join(''));
      page.cleanup();
    }
    const text = pages.join('\n\n');
    if (!text.trim()) throw new FileReadError('This PDF has no readable text. Scanned PDFs are not supported.');
    return text;
  } finally {
    await task.destroy();
  }
}

async function wordText(file: File): Promise<string> {
  const { default: mammoth } = await import('mammoth');
  const { value } = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
  return value;
}

function htmlEmailText(html: string): string {
  // Template contents stay inert. Only the resulting text leaves this function.
  const template = document.createElement('template');
  template.innerHTML = html;
  const { content } = template;
  content.querySelectorAll('script, style, title, template, noscript, iframe, object, svg, [hidden]')
    .forEach(element => element.remove());
  content.querySelectorAll('br, hr').forEach(element => element.replaceWith('\n'));
  content.querySelectorAll('address, blockquote, div, h1, h2, h3, h4, h5, h6, li, p, pre, tr').forEach(element => {
    element.before('\n');
    element.after('\n');
  });
  content.querySelectorAll('td, th').forEach(element => element.after('\t'));
  return content.textContent ?? '';
}

async function emailText(file: File): Promise<string> {
  const { default: PostalMime } = await import('postal-mime');
  const message = await PostalMime.parse(file, { forceRfc822Attachments: true });
  if (!message.headers.some(header => /^(from|sender|to|subject|date|message-id|received|mime-version|content-type)$/.test(header.key))) {
    throw new FileReadError('This file does not look like an email. Try exporting the message again as .eml.');
  }
  const sender = message.from ?? message.sender;
  const address = sender?.address;
  const from = sender?.name && address ? `${sender.name} <${address}>` : sender?.name || address;
  const date = message.headers.find(header => header.key === 'date')?.value;
  const headers = [from && `From: ${from}`, date && `Date: ${date}`, message.subject && `Subject: ${message.subject}`].filter(Boolean);
  const body = message.text?.trim() ? message.text : message.html ? htmlEmailText(message.html) : message.text ?? '';
  return headers.length ? `${headers.join('\n')}\n\n${body}` : body;
}

async function plainText(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  try {
    const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    if (!text.includes('\0')) return text;
  } catch { /* Report the same error for invalid encodings and binary data. */ }
  throw new FileReadError('This file is not readable text. Try saving it as a UTF-8 .txt file.');
}

export async function readSourceFile(file: File): Promise<Omit<Source, 'id'>> {
  const extension = file.name.match(/\.([^.]+)$/)?.[1].toLowerCase();
  if (!extension || !Object.hasOwn(FILE_KINDS, extension)) {
    throw new FileReadError('Choose a PDF, .docx, .eml, or .txt file. Older .doc files need to be saved as .docx first.');
  }
  if (file.size > MAX_FILE_SIZE) throw new FileReadError('This file is larger than 10 MB. Choose a smaller file.');
  const kind = FILE_KINDS[extension as keyof typeof FILE_KINDS];
  const readers = { pdf: pdfText, docx: wordText, email: emailText, text: plainText };
  try {
    const text = await readers[kind](file);
    if (!text.trim()) throw new FileReadError('This file has no readable text.');
    return { name: file.name, kind, text };
  } catch (error) {
    if (error instanceof FileReadError) throw error;
    if (error instanceof Error && error.name === 'PasswordException') {
      throw new FileReadError('This PDF is password-protected. Choose an unlocked copy.');
    }
    throw new FileReadError('This file could not be read. It may be damaged or password-protected. Try an unlocked copy.');
  }
}
