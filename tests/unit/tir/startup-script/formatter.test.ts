import type { TirStartupScriptItem } from '../../../../src/tir/startup-script/types.js';
import { renderTirStartupScriptResult } from '../../../../src/tir/startup-script/formatter.js';

const SCRIPT: TirStartupScriptItem = {
  id: 61,
  name: 'bootstrap',
  script: '#!/bin/sh\necho hi\n'
};

function render(
  result: Parameters<typeof renderTirStartupScriptResult>[0]
): string {
  return renderTirStartupScriptResult(result, false);
}

describe('renderTirStartupScriptResult', () => {
  it('prints JSON when asked', () => {
    expect(
      renderTirStartupScriptResult({ action: 'get', item: SCRIPT }, true)
    ).toContain('"action": "get"');
  });

  it('renders every action, empty and populated lists, and adds a missing newline', () => {
    expect(render({ action: 'list', items: [] })).toContain(
      'No startup scripts in this project'
    );
    expect(
      render({ action: 'list', items: [{ id: 61, name: 'bootstrap' }] })
    ).toContain('bootstrap');
    expect(render({ action: 'get', item: SCRIPT })).toBe(
      'bootstrap (61)\n\n#!/bin/sh\necho hi\n'
    );
    expect(
      render({ action: 'get', item: { ...SCRIPT, script: 'echo hi' } })
    ).toBe('bootstrap (61)\n\necho hi\n');
    expect(
      render({ action: 'create', items: [SCRIPT], waited: false })
    ).toContain('Created startup script 61 (bootstrap)');
    expect(
      render({
        action: 'update',
        changed: true,
        item: SCRIPT,
        startup_script_id: 61,
        waited: false
      })
    ).toContain('Updated startup script 61');
    expect(
      render({
        action: 'update',
        changed: false,
        item: SCRIPT,
        startup_script_id: 61,
        waited: false
      })
    ).toContain('nothing changed');
    expect(
      render({
        action: 'delete',
        cancelled: true,
        startup_script_id: 61,
        waited: false
      })
    ).toContain('Deletion cancelled');
    expect(
      render({
        action: 'delete',
        cancelled: false,
        startup_script_id: 61,
        waited: false
      })
    ).toContain('Deleted startup script 61');
  });
});
