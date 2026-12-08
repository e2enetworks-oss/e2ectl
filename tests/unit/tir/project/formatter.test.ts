import {
  renderTirProjectMemberResult,
  renderTirProjectResult
} from '../../../../src/tir/project/index.js';

describe('tir project member formatter', () => {
  it('renders the member list with each member and their role', () => {
    const output = renderTirProjectMemberResult(
      {
        action: 'member-list',
        items: [
          {
            email: 'asha@example.com',
            id: 7,
            name: 'Asha',
            role: 'ProjectLead'
          }
        ],
        project_id: 33
      },
      false
    );

    expect(output).toContain('asha@example.com');
    expect(output).toContain('ProjectLead');
    expect(output).not.toContain('member get');
  });

  it('says when a project has no members', () => {
    const output = renderTirProjectMemberResult(
      { action: 'member-list', items: [], project_id: 33 },
      false
    );

    expect(output).toBe('No members found in TIR project 33.\n');
  });

  it('emits stable JSON with sorted keys', () => {
    const output = renderTirProjectMemberResult(
      {
        action: 'member-list',
        items: [
          {
            email: 'asha@example.com',
            id: 7,
            name: 'Asha',
            role: 'ProjectLead'
          }
        ],
        project_id: 33
      },
      true
    );

    expect(JSON.parse(output)).toEqual({
      action: 'member-list',
      items: [
        {
          email: 'asha@example.com',
          id: 7,
          name: 'Asha',
          role: 'ProjectLead'
        }
      ],
      project_id: 33
    });
    expect(output.indexOf('"action"')).toBeLessThan(output.indexOf('"items"'));
  });

  it('still renders the project list', () => {
    const output = renderTirProjectResult(
      {
        account_id: 11,
        action: 'list',
        items: [{ created_at: '2026-01-02', id: 33, name: 'research' }]
      },
      false
    );

    expect(output).toContain('research');
  });
});
