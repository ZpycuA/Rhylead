/*!
 * Rhylead Code Editor — a lightweight transparent-textarea editor with a
 * custom JavaScript highlighter. It needs no external editor library.
 */
(function (root) {
  'use strict';

  const KEYWORDS = new Set([
    'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'of', 'in', 'while', 'do',
    'switch', 'case', 'break', 'continue', 'new', 'class', 'this', 'true', 'false', 'null',
    'undefined', 'typeof', 'try', 'catch', 'finally', 'throw', 'async', 'await', 'yield', 'delete',
    'void', 'default', 'extends', 'super', 'static', 'get', 'set'
  ]);
  const BUILTINS = new Set([
    'project', 'track', 'section', 'bb', 'bars', 'sec', 'chance', 'rand', 'randInt', 'pick',
    'shuffle', 'voicing', 'scale', 'log', 'Math', 'JSON', 'console', 'Array', 'Object', 'Number',
    'String', 'Boolean', 'Date', 'RegExp', 'Map', 'Set', 'Promise'
  ]);

  function escapeHtml(text) {
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function isIdentStart(ch) {
    return /[A-Za-z_$]/.test(ch) || ch > '\u007f';
  }
  function isIdentPart(ch) {
    return /[A-Za-z0-9_$]/.test(ch) || ch > '\u007f';
  }
  function isDigit(ch) {
    return ch >= '0' && ch <= '9';
  }

  /**
   * A small scanner is more robust than stacked regexes for strings and
   * comments, and it is fast enough for score-sized documents.
   */
  function highlightJs(source) {
    let out = '';
    let i = 0;
    const len = source.length;
    let previousToken = '';

    function emit(text, cls) {
      if (cls) out += '<span class="tok-' + cls + '">' + escapeHtml(text) + '</span>';
      else out += escapeHtml(text);
    }

    while (i < len) {
      const ch = source[i];

      if (ch === '/' && source[i + 1] === '/') {
        let end = source.indexOf('\n', i);
        if (end === -1) end = len;
        emit(source.slice(i, end), 'comment');
        previousToken = 'comment';
        i = end;
        continue;
      }
      if (ch === '/' && source[i + 1] === '*') {
        let end = source.indexOf('*/', i + 2);
        end = end === -1 ? len : end + 2;
        emit(source.slice(i, end), 'comment');
        previousToken = 'comment';
        i = end;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') {
        const quote = ch;
        let j = i + 1;
        while (j < len) {
          if (source[j] === '\\') { j += 2; continue; }
          if (source[j] === quote) { j++; break; }
          if (quote !== '`' && source[j] === '\n') break;
          j++;
        }
        emit(source.slice(i, j), 'string');
        previousToken = 'string';
        i = j;
        continue;
      }
      if (isDigit(ch) || (ch === '.' && isDigit(source[i + 1]))) {
        let j = i + 1;
        while (j < len && /[0-9a-fA-FxX._]/.test(source[j])) j++;
        emit(source.slice(i, j), 'number');
        previousToken = 'number';
        i = j;
        continue;
      }
      if (isIdentStart(ch)) {
        let j = i + 1;
        while (j < len && isIdentPart(source[j])) j++;
        const word = source.slice(i, j);
        const next = source[j];
        const prev = source[i - 1];
        let cls = '';
        if (previousToken === 'dot') cls = 'property';
        else if (KEYWORDS.has(word)) cls = 'keyword';
        else if (BUILTINS.has(word)) cls = 'builtin';
        else if (next === '(') cls = 'function';
        else if (word === 'function') cls = 'keyword';
        emit(word, cls);
        previousToken = 'ident';
        // Peek over whitespace to remember a property-access dot for the next token.
        if (next === '.') previousToken = 'ident';
        i = j;
        continue;
      }
      if (ch === '.') {
        // Let the next identifier know it is a property. Emit the dot plainly.
        out += '.';
        previousToken = 'dot';
        i++;
        continue;
      }
      if (/\s/.test(ch)) {
        out += ch;
        if (ch === '\n') previousToken = 'newline';
        i++;
        continue;
      }
      // Any other punctuation resets the dot context.
      if (ch !== ')' && ch !== ']' && ch !== '}') previousToken = 'punct';
      out += escapeHtml(ch);
      i++;
    }
    return out;
  }

  class CodeEditor {
    constructor(options) {
      this.textarea = options.textarea;
      this.highlight = options.highlight;
      this.gutter = options.gutter;
      this.highlightCode = this.highlight.querySelector('code');
      this.onChange = options.onChange || function () {};
      this.onCursor = options.onCursor || function () {};
      this.onRun = options.onRun || function () {};
      this.onSave = options.onSave || function () {};
      this.errorLine = null;
      this._lineNumbers = this.gutter.querySelector('.line-numbers');
      this._value = '';
      this._raf = null;
      this._bind();
      this.refresh();
    }

    _bind() {
      const ta = this.textarea;
      ta.addEventListener('input', () => {
        this._inputEventSeen = true;
        this.refresh();
        this.onChange(ta.value);
      });
      ta.addEventListener('scroll', () => this._syncScroll());
      ta.addEventListener('keydown', (event) => this._keydown(event));
      ta.addEventListener('keyup', () => this._updateCursor());
      ta.addEventListener('click', () => this._updateCursor());
      ta.addEventListener('select', () => this._updateCursor());
      ta.addEventListener('focus', () => this.root().classList.add('is-focused'));
      ta.addEventListener('blur', () => this.root().classList.remove('is-focused'));
      document.addEventListener('selectionchange', () => {
        if (document.activeElement === ta) this._updateCursor();
      });
    }

    root() {
      return this.textarea.closest('.editor');
    }

    setValue(value, options) {
      const opts = options || {};
      this.textarea.value = value == null ? '' : String(value);
      if (opts.resetScroll !== false) {
        this.textarea.scrollTop = 0;
        this.textarea.scrollLeft = 0;
      }
      this.refresh();
      this._updateCursor();
      if (opts.focus) this.textarea.focus();
    }

    getValue() {
      return this.textarea.value;
    }

    refresh() {
      const text = this.textarea.value;
      this._value = text;
      this.highlightCode.innerHTML = highlightJs(text) + (text.endsWith('\n') ? ' ' : '\n');
      this._renderGutter();
      this._syncScroll();
      this._applyError();
    }

    _renderGutter() {
      const lines = this.textarea.value.split('\n').length;
      let html = '';
      for (let i = 1; i <= lines; i++) html += '<span class="ln' + (this.errorLine === i ? ' has-error' : '') + '">' + i + '</span>';
      this._lineNumbers.innerHTML = html;
    }

    _syncScroll() {
      const ta = this.textarea;
      this.highlight.scrollTop = ta.scrollTop;
      this.highlight.scrollLeft = ta.scrollLeft;
      if (this._lineNumbers) this._lineNumbers.style.transform = 'translateY(' + (-ta.scrollTop) + 'px)';
    }

    _updateCursor() {
      const ta = this.textarea;
      const pos = ta.selectionStart || 0;
      const before = ta.value.slice(0, pos);
      const line = before.split('\n').length;
      const lastBreak = before.lastIndexOf('\n');
      const col = pos - lastBreak;
      const lines = this._lineNumbers ? this._lineNumbers.children : [];
      for (let i = 0; i < lines.length; i++) lines[i].classList.toggle('is-active', i + 1 === line);
      this.onCursor({ line: line, column: col });
    }

    _applyError() {
      if (this._lineNumbers) {
        Array.prototype.forEach.call(this._lineNumbers.children, (el, i) => {
          el.classList.toggle('has-error', this.errorLine === i + 1);
        });
      }
    }

    setErrorLine(line) {
      this.errorLine = line || null;
      this._applyError();
    }

    focusLine(line) {
      const ta = this.textarea;
      const lines = ta.value.split('\n');
      const target = Math.max(1, Math.min(lines.length, line || 1));
      let pos = 0;
      for (let i = 0; i < target - 1; i++) pos += lines[i].length + 1;
      ta.focus();
      ta.setSelectionRange(pos, pos);
      const lineHeight = parseFloat(getComputedStyle(ta).lineHeight) || 22;
      ta.scrollTop = Math.max(0, (target - 1) * lineHeight - ta.clientHeight * 0.35);
      this._syncScroll();
      this._updateCursor();
    }

    insertAtCursor(text) {
      const ta = this.textarea;
      ta.focus();
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      const before = ta.value;
      this._inputEventSeen = false;
      let inserted = false;
      try {
        inserted = document.execCommand && document.execCommand('insertText', false, text);
      } catch (e) { inserted = false; }
      if (!inserted) {
        ta.setRangeText(text, start, end, 'end');
        ta.dispatchEvent(new Event('input', { bubbles: true }));
      } else if (!this._inputEventSeen) {
        // The browser normally fires input itself. If it did not, dispatch so
        // autosave / auto-run stay in sync with the visible code.
        if (ta.value !== before) ta.dispatchEvent(new Event('input', { bubbles: true }));
        else this.refresh();
      }
    }

    _keydown(event) {
      const ta = this.textarea;
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault();
        this.onRun();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        this.onSave();
        return;
      }
      if (event.key === 'Tab') {
        event.preventDefault();
        this._insertText('  ');
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        const pos = ta.selectionStart;
        const before = ta.value.slice(0, pos);
        const lineStart = before.lastIndexOf('\n') + 1;
        const currentLine = before.slice(lineStart);
        const indent = currentLine.match(/^[ \t]*/)[0];
        let extra = '';
        if (/[{[(\]]\s*$/.test(before)) extra = '  ';
        // If the next character is a closing bracket, mirror the indent nicely.
        const after = ta.value.slice(ta.selectionEnd);
        if (extra && /^[}\])]/.test(after)) {
          this._insertText('\n' + indent + extra + '\n' + indent);
          const cursor = ta.selectionStart;
          // Move to the end of the first inserted line.
          ta.setSelectionRange(cursor - indent.length - 1, cursor - indent.length - 1);
        } else {
          this._insertText('\n' + indent + extra);
        }
        return;
      }
    }

    _insertText(text) {
      this.insertAtCursor(text);
      this.refresh();
      this._updateCursor();
    }
  }

  root.RhylEditor = { CodeEditor: CodeEditor, highlightJs: highlightJs };
})(typeof globalThis !== 'undefined' ? globalThis : this);
