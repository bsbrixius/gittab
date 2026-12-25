import { expect } from '@open-wc/testing';
import {
  allSnippets,
  claudeCodeSnippet,
  cursorSnippet,
  mcpUrl,
  stdioSnippet,
  vscodeSnippet,
} from '../mcp-snippets.ts';

describe('mcp-snippets', () => {
  const token = 'gnc_abc123';

  it('points every client at the local /mcp endpoint', () => {
    expect(mcpUrl(3001)).to.equal('http://127.0.0.1:3001/mcp');
  });

  it('builds the Claude Code command with a quoted header', () => {
    expect(claudeCodeSnippet(4000, token)).to.equal(
      "claude mcp add --transport http gittab http://127.0.0.1:4000/mcp --header 'Authorization: Bearer gnc_abc123'",
    );
    expect(claudeCodeSnippet(1, "it's")).to.contain(`'Authorization: Bearer it'\\''s'`);
  });

  it('builds Cursor and VS Code JSON with the bearer header', () => {
    const cursor = JSON.parse(cursorSnippet(3001, token));
    expect(cursor.mcpServers.gittab).to.deep.equal({
      url: 'http://127.0.0.1:3001/mcp',
      headers: { Authorization: 'Bearer gnc_abc123' },
    });
    const vscode = JSON.parse(vscodeSnippet(3001, token));
    expect(vscode.servers.gittab).to.deep.equal({
      type: 'http',
      url: 'http://127.0.0.1:3001/mcp',
      headers: { Authorization: 'Bearer gnc_abc123' },
    });
  });

  it('builds a stdio launcher passing the token through the environment', () => {
    const stdio = JSON.parse(stdioSnippet(3001, token, '/Applications/GitTab.app/Contents/MacOS/gittab', ['--mcp-stdio']));
    expect(stdio.mcpServers.gittab).to.deep.equal({
      command: '/Applications/GitTab.app/Contents/MacOS/gittab',
      args: ['--mcp-stdio'],
      env: { GITTAB_MCP_TOKEN: 'gnc_abc123', GITTAB_MCP_URL: 'http://127.0.0.1:3001/mcp' },
    });
  });

  it('offers stdio only when the launcher is known', () => {
    expect(allSnippets(3001, token, null).map((s) => s.kind)).to.deep.equal(['claude-code', 'cursor', 'vscode']);
    expect(allSnippets(3001, token, { program: 'g', args: ['--mcp-stdio'] }).map((s) => s.kind)).to.include('stdio');
  });
});
