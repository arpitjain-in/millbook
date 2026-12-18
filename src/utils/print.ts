/** Shared print helpers for invoices (80mm thermal and A4 HTML). */

// Wait for every <img> (logo/watermark) to finish loading before printing —
// calling print() right after document.write() can otherwise fire before
// the top-left logo has loaded, leaving it blank in the printed output.
// A timeout fallback guards against printing never happening if an image
// request stalls.
export const PRINT_SCRIPT: string = `<script>
    window.onafterprint=function(){window.close()};
    var __printed=false;
    function __doPrint(){ if(__printed) return; __printed=true; window.print(); }
    var __imgs=document.images, __pending=0;
    for (var i=0;i<__imgs.length;i++) {
      if (!__imgs[i].complete) {
        __pending++;
        __imgs[i].addEventListener('load', function(){ if(--__pending<=0) __doPrint(); });
        __imgs[i].addEventListener('error', function(){ if(--__pending<=0) __doPrint(); });
      }
    }
    if (__pending===0) __doPrint();
    setTimeout(__doPrint, 3000);
  <\/script>`;

export function printThermal(text: string, title: string): void {
  const w = window.open('', '_blank', 'width=302,height=600');
  if (!w) return;
  const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  w.document.write(`<!DOCTYPE html><html><head>
    <meta charset="utf-8" />
    <title>${title}</title>
    <style>
      @page {
        size: 80mm auto;
        margin: 3mm 3mm;
      }
      * {
        box-sizing: border-box;
      }
      html, body {
        width: 80mm;
        max-width: 80mm;
        margin: 0;
        padding: 0;
        font-family: 'Courier New', Courier, monospace;
        font-size: 12px;
        font-weight: bold;
        line-height: 1.35;
        color: #000;
        background: #fff;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
      pre {
        white-space: pre;
        word-wrap: break-word;
        overflow-wrap: break-word;
        margin: 0;
        width: 100%;
        font-weight: bold;
      }
    </style>
  </head><body><pre>${escaped}</pre>${PRINT_SCRIPT}</body></html>`);
  w.document.close();
  w.focus();
}

/** Open an A4 invoice HTML document in a new window and print it. */
export function printHtml(html: string): void {
  const w = window.open('', '_blank', 'width=794,height=1123');
  if (!w) return;
  w.document.write(html.replace('</body>', `${PRINT_SCRIPT}</body>`));
  w.document.close();
  w.focus();
}
