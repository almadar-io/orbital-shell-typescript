// @vitest-environment jsdom
/**
 * A list row inside a tab reads the state of the trait that drew it, on a server that holds the page state and on one
 * that does not (KFlow's path page: "expected string, number or boolean, got null" in place of the whole page).
 */
import { describe, it, expect } from 'vitest';
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { createInProcessTransport, evaluateOnKernel, type EventTransport } from '@almadar/shell-runtime';
import type { OrbitalSchema } from '@almadar/core';
import { OrbPreview } from '../OrbPreview';
import { nativeMemoryPersistence, openLocalKernel } from '../../runtime/index';
import { loadTestKernel } from '../../test-support/kernel-engine';
import { clientProgram } from '../../test-support/lolo-program';
import { statelessKernelTransport } from '../../test-support/stateless-kernel';

const PROGRAM = `app rows [
  version: "1.0.0"
]

orbital Paths {
  type Concept = { id : string!, name : string! }
  type Scene = { phase : string!, graphId : string!, title : string, selectedIds : [string]!, concepts : [Concept]! }

  entity PathModel [runtime] {
    id : string!
    phase : string = "loading"
    graphId : string = ""
    title : string
    selectedIds : [string] = []
    concepts : [Concept] = []
  }

  entity PathView [runtime] {
    id : string!
    scene : Scene = { phase: "loading", graphId: "", selectedIds: [], concepts: [] }
  }

  trait Model -> PathModel {
    initial: loading

    state loading {
      INIT -> ready
        (set @entity.graphId "g1")
        (set @entity.concepts [{ id: "c1", name: "First" }, { id: "c2", name: "Second" }])
        (set @entity.selectedIds ["g1:c2"])
        (set @entity.phase "ready")
        (emit SCENE { scene: @entity })
    }
    state ready {
      INIT -> ready
        (emit SCENE { scene: @entity })
    }

    emits {
      SCENE -> external { scene : Scene! }
    }
  }

  trait View -> PathView [client] {
    initial: shown

    state shown {
      INIT -> shown
      SCENE -> shown when (= ?scene.phase "ready")
        (set @entity.scene ?scene)
        (render-ui main { type: tabs, variant: pills, defaultActiveTab: "level-1", items: [{ id: "level-1", label: "Level 1", content: { type: stack, direction: vertical, gap: md, children: [
          { type: data-list, entity: @entity.scene.concepts, fields: [{ name: name, variant: h5 }], renderItem: (fn item { type: stack, direction: horizontal, gap: md, children: [
            { type: typography, variant: body, content: @item.name },
            { type: typography, variant: caption, content: (if (array/includes @entity.scene.selectedIds (str/concat @entity.scene.graphId ":" @item.id)) (str/concat "picked " @item.id) (str/concat "free " @item.id)) }
          ] }) }
        ] } }] })
    }

    listens {
      SCENE { scene : Scene! }
      Model.SCENE -> SCENE
    }
  }

  page "/" as Home -> Model, View [access: public]
}
`;

/** One kernel that keeps the page's state between requests, as \`orb serve\` does. */
function servedTransport(schema: OrbitalSchema): EventTransport {
  const engine = loadTestKernel().then((kernel) => openLocalKernel({ kernel, schema, halves: 'split', persistence: nativeMemoryPersistence(kernel), clockMoved: () => undefined }));
  return createInProcessTransport(async (orbital, request) => evaluateOnKernel({ engine: await engine, orbital }, request, request.locale), { carriesCircuitState: false });
}

describe('a list row reads the state of the trait that drew it', () => {
  it.each([
    ['holds the page state', servedTransport],
    ['is sent the page state', statelessKernelTransport],
  ])('on a server that %s', async (_name, transportOf) => {
    const schema = clientProgram(PROGRAM);
    render(
      <MemoryRouter>
        <OrbPreview schema={schema} transport={transportOf(schema)} initialPagePath="/" isolated />
      </MemoryRouter>,
    );
    expect(await screen.findByText('picked c2', {}, { timeout: 20_000 })).toBeTruthy();
    expect(screen.getByText('free c1')).toBeTruthy();
  }, 60_000);
});
