/**
 * A reference-form orbital (`orbital X = Alias.orbitals.Y { … }`) is emitted by
 * the compiler with the placeholder entity `Alias.orbitals.Y.entity`, its
 * import body under `reference`, and no `pages` of its own. The reader carries
 * that shape as written.
 */
import { describe, it, expect } from 'vitest';
import { readValidatedProgram } from '../src/types/program-document';

describe('reference-form orbital read', () => {
  it('carries the emitted placeholder entity and reference body as written', () => {
    const text = JSON.stringify({
      name: 'App',
      orbitals: [
        {
          name: 'HelpOrbital',
          uses: [{ from: 'std/behaviors/std-agent-assistant', as: 'Agent' }],
          entity: 'Agent.orbitals.AgentAssistantOrbital.entity',
          traits: [],
          pages: [],
          reference: { ref: 'Agent.orbitals.AgentAssistantOrbital', omit: ['AssistantDock'] },
        },
      ],
    });
    const program = readValidatedProgram(text);
    expect(program.orbitals[0].entity).toBe('Agent.orbitals.AgentAssistantOrbital.entity');
    expect(program.orbitals[0].reference).toEqual({ ref: 'Agent.orbitals.AgentAssistantOrbital', omit: ['AssistantDock'] });
  });
});
