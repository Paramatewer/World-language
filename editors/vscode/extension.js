// World language support: ขีดเส้นแดงตาม error จาก `node world.js check --json`
const vscode = require('vscode');
const cp = require('child_process');
const fs = require('fs');
const path = require('path');

let warned = false;

function findCompiler(doc) {
  const cfg = vscode.workspace.getConfiguration('world');
  const set = cfg.get('compilerPath');
  if (set) return fs.existsSync(set) ? set : null;
  const dirs = [];
  const ws = vscode.workspace.getWorkspaceFolder(doc.uri);
  if (ws) dirs.push(ws.uri.fsPath);
  for (let d = path.dirname(doc.uri.fsPath); ; d = path.dirname(d)) {
    dirs.push(d);
    if (path.dirname(d) === d) break;
  }
  for (const d of dirs) {
    const c = path.join(d, 'world.js');
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function activate(context) {
  const diagnostics = vscode.languages.createDiagnosticCollection('world');
  context.subscriptions.push(diagnostics);
  const timers = new Map();

  function check(doc) {
    if (doc.languageId !== 'world' || doc.uri.scheme !== 'file') return;
    const compiler = findCompiler(doc);
    if (!compiler) {
      if (!warned) {
        warned = true;
        vscode.window.showInformationMessage('World: world.js not found. Put it in your project folder or set "world.compilerPath" to enable error checking.');
      }
      return;
    }
    const node = vscode.workspace.getConfiguration('world').get('nodePath') || 'node';
    const file = doc.uri.fsPath;
    // ตรวจจากไฟล์บนดิสก์ (ต้อง save ก่อนจึงเห็นผลล่าสุด)
    cp.execFile(node, [compiler, 'check', file, '--json'], { cwd: path.dirname(file), timeout: 15000 }, (err, stdout) => {
      let list;
      try { list = JSON.parse(stdout); } catch (e) { return; }
      const mine = list.filter((d) => d.file && path.resolve(d.file) === path.resolve(file));
      diagnostics.set(doc.uri, mine.map((d) => {
        const line = Math.max(0, d.line - 1), col = Math.max(0, d.col - 1);
        const diag = new vscode.Diagnostic(
          new vscode.Range(line, col, line, col + Math.max(1, d.length)),
          d.help ? `${d.message}\nhelp: ${d.help}` : d.message,
          vscode.DiagnosticSeverity.Error);
        diag.source = 'world';
        return diag;
      }));
    });
  }

  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument(check),
    vscode.workspace.onDidSaveTextDocument(check),
    vscode.workspace.onDidCloseTextDocument((d) => diagnostics.delete(d.uri)));
  vscode.workspace.textDocuments.forEach(check);
}

function deactivate() {}
module.exports = { activate, deactivate };
