import * as vega from 'vega';
import {View, Spec as VgSpec, logger} from 'vega';
import {expressionInterpreter} from 'vega-interpreter';
import * as vl from 'vega-lite';
import {compile, TopLevelSpec} from 'vega-lite';
import {expect, test, vi} from 'vitest';
import embed, {guessMode, Mode} from '../src/embed.js';

const vlSpec: TopLevelSpec = {
  data: {values: [1, 2, 3]},
  encoding: {},
  mark: 'point',
};

const vgSpec = compile(vlSpec).spec;

const dateSpec = {
  $schema: 'https://vega.github.io/schema/vega/v6.json',
  data: [
    {
      name: 'dates',
      format: {parse: {debut: 'utc:%Y-%m-%d'}},
      values: [{debut: '2022-11-07'}],
    },
  ],
  marks: [{type: 'text', from: {data: 'dates'}, encode: {update: {text: {field: 'debut'}}}}],
} as VgSpec;

const testLogger = logger(vega.Warn);

const vlSpecCustomFunction: TopLevelSpec = {
  data: {values: [1, 2, 3]},
  encoding: {
    y: {
      axis: {
        format: '',
        formatType: 'simpleFunction',
      },
    },
  },
  mark: 'point',
  transform: [
    {calculate: 'simpleFunction()', as: 'result1'},
    {calculate: 'functionWithVisitor()', as: 'result2'},
  ],
};

test('embed returns result', async () => {
  const el = document.createElement('div');
  const result = await embed(el, vlSpec);
  expect(result).toBeDefined();
  expect(result.spec).toBeDefined();
  expect(result.vgSpec).toBeDefined();
  expect(result.view).toBeDefined();
  expect(result.finalize).toBeDefined();
});

test('can change renderer to SVG', async () => {
  const el = document.createElement('div');
  await embed(el, vlSpec, {renderer: 'svg'});
  expect(el.children[0].children[0].tagName).toBe('svg');
});

test('creates simple actions for Vega-Lite', async () => {
  const el = document.createElement('div');
  await embed(el, vlSpec, {defaultStyle: false});
  expect(el.children[1].classList[0]).toBe('vega-actions');
});

test('creates default actions for Vega-Lite', async () => {
  const el = document.createElement('div');
  await embed(el, vlSpec);
  expect(el.children[1].tagName).toBe('DETAILS');
  expect(el.children[1].children[1].classList[0]).toBe('vega-actions');
  expect(el.children[1].children[1].childElementCount).toBe(5);
});

test('creates all actions for Vega-Lite', async () => {
  const el = document.createElement('div');
  await embed(el, vlSpec, {actions: true});
  expect(el.children[1].children[1].childElementCount).toBe(5);
});

test('can disable actions', async () => {
  const el = document.createElement('div');
  await embed(el, vlSpec, {actions: false});
  expect(el.childElementCount).toBe(2);
});

test('can disable specific actions', async () => {
  const el = document.createElement('div');
  await embed(el, vlSpec, {actions: {export: false}});
  expect(el.children[1].children[1].childElementCount).toBe(3);
});

test('can disable export actions', async () => {
  const el = document.createElement('div');
  await embed(el, vlSpec, {actions: {export: {svg: false}}});
  expect(el.children[1].children[1].childElementCount).toBe(4);
});

test.each([
  {defaultStyle: true, actions: true, count: 5},
  {defaultStyle: false, actions: true, count: 5},
  {defaultStyle: true, actions: {export: false, compiled: false, fullscreen: false, editor: false}, count: 1},
])(
  'finalize removes actions and their listeners (defaultStyle: $defaultStyle, links: $count)',
  async ({defaultStyle, actions, count}) => {
    const el = document.createElement('div');
    const {view, finalize} = await embed(el, vlSpec, {defaultStyle, actions});
    const links = el.querySelectorAll<HTMLAnchorElement>('.vega-actions a');
    expect(links).toHaveLength(count);
    const toImageURL = vi.spyOn(view, 'toImageURL').mockResolvedValue('data:,');
    const open = vi.spyOn(window, 'open').mockReturnValue(null);

    try {
      finalize();
      expect(el.querySelector('details, .vega-actions')).toBeNull();
      expect(el.classList.contains('has-actions')).toBe(false);
      expect(el.querySelector('.chart-wrapper svg')).not.toBeNull();
      for (const link of links) {
        link.dispatchEvent(new MouseEvent('mousedown'));
        link.click();
      }
      expect(toImageURL).not.toHaveBeenCalled();
      expect(open).not.toHaveBeenCalled();
    } finally {
      open.mockRestore();
      toImageURL.mockRestore();
    }
  },
);

test('finalizing a previous embed preserves the new actions in the same element', async () => {
  const el = document.createElement('div');
  const previous = await embed(el, vlSpec);
  const current = await embed(el, vlSpec);

  previous.finalize();
  expect(el.classList.contains('has-actions')).toBe(true);
  expect(el.querySelector('.vega-actions')).not.toBeNull();
  current.finalize();
});

test.each([true, false])('shows a close button only while fullscreen (defaultStyle: %s)', async (defaultStyle) => {
  const el = document.createElement('div');
  const other = document.createElement('div');
  document.body.append(el, other);
  let fullscreenElement: HTMLElement | null = null;
  const setFullscreen = (value: HTMLElement | null) => {
    fullscreenElement = value;
    document.dispatchEvent(new Event('fullscreenchange'));
  };
  const requestFullscreen = vi.fn(() => Promise.resolve(setFullscreen(el)));
  const exitFullscreen = vi.fn(() => Promise.resolve(setFullscreen(null)));
  Object.defineProperty(el, 'requestFullscreen', {value: requestFullscreen});
  Object.defineProperty(other, 'requestFullscreen', {value: () => Promise.resolve(setFullscreen(other))});
  Object.defineProperties(document, {
    fullscreenEnabled: {value: true, configurable: true},
    fullscreenElement: {get: () => fullscreenElement, configurable: true},
    exitFullscreen: {value: exitFullscreen, configurable: true},
  });

  try {
    const {finalize} = await embed(el, vlSpec, {defaultStyle});
    const {finalize: finalizeOther} = await embed(
      other,
      {...vlSpec, background: 'black'},
      {
        actions: true,
        i18n: {FULLSCREEN_ACTION: 'Full screen', EXIT_FULLSCREEN_ACTION: 'Close chart'},
      },
    );
    const summary = el.querySelector('summary');
    const menu = el.querySelector<HTMLElement>(defaultStyle ? 'details' : '.vega-actions')!;
    const enter = el.querySelector<HTMLButtonElement>('.vega-fullscreen')!;
    const close = el.querySelector<HTMLButtonElement>('.vega-fullscreen-close')!;
    const otherClose = other.querySelector<HTMLButtonElement>('.vega-fullscreen-close')!;

    expect(enter.textContent).toBe('View Fullscreen');
    expect(enter.nextElementSibling?.textContent).toBe('Open in Vega Editor');
    expect(close.textContent).toBe('Close');
    expect(close.hidden).toBe(true);

    if (summary) {
      summary.click();
    }
    enter.click();
    expect(requestFullscreen).toHaveBeenCalledOnce();
    expect(menu.hidden).toBe(true);
    expect(close.hidden).toBe(false);
    expect(document.activeElement).toBe(close);
    expect(el.style.background).toBe('white');
    expect(otherClose.hidden).toBe(true);

    close.click();
    expect(exitFullscreen).toHaveBeenCalledOnce();
    expect(menu.hidden).toBe(false);
    expect(close.hidden).toBe(true);
    expect(document.activeElement).toBe(summary ?? enter);
    expect(el.style.background).toBe('');

    setFullscreen(other);
    expect(close.hidden).toBe(true);
    expect(other.style.background).toBe('black');
    expect(otherClose.hidden).toBe(false);
    expect(otherClose.textContent).toBe('Close chart');
    expect(other.querySelector('.vega-fullscreen')?.textContent).toBe('Full screen');
    setFullscreen(null);
    expect(otherClose.hidden).toBe(true);
    expect(other.querySelector<HTMLElement>('details')?.hidden).toBe(false);
    expect(document.activeElement).toBe(other.querySelector('summary'));
    finalizeOther();

    setFullscreen(el);
    finalize();
    expect(exitFullscreen).toHaveBeenCalledTimes(2);
    expect(el.querySelector('.vega-fullscreen-close')).toBeNull();
    expect(el.contains(menu)).toBe(false);
    setFullscreen(el);
    expect(el.style.background).toBe('');

    const {finalize: finalizeDisabled} = await embed(el, vlSpec, {actions: {fullscreen: false}});
    expect(el.querySelector('.vega-fullscreen')).toBeNull();
    expect(el.querySelector('.vega-fullscreen-close')).toBeNull();
    expect(el.querySelector('.vega-actions')?.textContent).toContain('Open in Vega Editor');
    finalizeDisabled();
  } finally {
    el.remove();
    other.remove();
    for (const key of ['fullscreenEnabled', 'fullscreenElement', 'exitFullscreen']) {
      Reflect.deleteProperty(document, key);
    }
  }
});

test('omits the fullscreen action when fullscreen is unavailable', async () => {
  const el = document.createElement('div');
  const {finalize} = await embed(el, vlSpec);
  expect(el.querySelector('.vega-fullscreen')).toBeNull();
  expect(el.querySelector('.vega-fullscreen-close')).toBeNull();
  finalize();
});

test('can open and close the actions menu within a shadow root', async () => {
  const host = document.createElement('div');
  const root = host.attachShadow({mode: 'open'});
  const el = document.createElement('div');
  root.append(el);
  document.body.append(host);
  const {finalize} = await embed(el, vlSpec);

  try {
    const details = el.querySelector('details')!;
    const summary = details.querySelector('summary')!;
    summary.click();
    expect(details.open).toBe(true);
    summary.click();
    expect(details.open).toBe(false);
  } finally {
    finalize();
    host.remove();
  }
});

test('creates default download filename for svg', async () => {
  const el = document.createElement('div');
  await embed(el, vlSpec, {actions: true});
  expect(el.children[1].children[1].children[0].getAttribute('download')).toBe('visualization.svg');
});

test('create default download filename for png', async () => {
  const el = document.createElement('div');
  await embed(el, vlSpec);
  expect(el.children[1].children[1].children[1].getAttribute('download')).toBe('visualization.png');
});

test('can use custom download filename for svg', async () => {
  const el = document.createElement('div');
  await embed(el, vlSpec, {downloadFileName: 'your_chart'});
  expect(el.children[1].children[1].children[0].getAttribute('download')).toBe('your_chart.svg');
});

test('can use custom download filename for png', async () => {
  const el = document.createElement('div');
  await embed(el, vlSpec, {downloadFileName: 'my_chart'});
  expect(el.children[1].children[1].children[1].getAttribute('download')).toBe('my_chart.png');
});

test('creates default actions for Vega', async () => {
  const el = document.createElement('div');
  await embed(el, vgSpec);
  expect(el.classList[0]).toBe('vega-embed');
  expect(el.classList[1]).toBe('has-actions');
  expect(el.children[1].children[1].classList[0]).toBe('vega-actions');
  expect(el.children[1].children[1].childElementCount).toBe(4);
});

test('does not set has-actions if actions are not specified', async () => {
  const el = document.createElement('div');
  await embed(el, vlSpec, {actions: false});
  expect(el.classList).toHaveLength(1);
  expect(el.querySelector('.has-actions')).toBeNull();
});

test('shows actions in menu if defaultStyle and forceActionsMenu are both false', async () => {
  const el = document.createElement('div');
  await embed(el, vlSpec, {defaultStyle: false, forceActionsMenu: false});
  expect(el.querySelector('details')).toBeNull();
});

test('shows actions in menu if defaultStyle is false and forceActionsMenu is true', async () => {
  const el = document.createElement('div');
  await embed(el, vlSpec, {defaultStyle: false, forceActionsMenu: true});
  expect(el.querySelector('details')).not.toBeNull();
});

test('add fix-x class when needed', async () => {
  const el = document.createElement('div');
  await embed(el, {
    autosize: 'fit-x',
  });
  expect(el.children[0].classList).toHaveLength(2);
  expect(el.children[0].classList[1]).toBe('fit-x');

  await embed(el, {
    autosize: {
      type: 'fit-x',
    },
  });
  expect(el.children[0].classList).toHaveLength(2);
  expect(el.children[0].classList[1]).toBe('fit-x');
});

test('add fix-y class when needed', async () => {
  const el = document.createElement('div');
  await embed(el, {
    autosize: 'fit-y',
  });
  expect(el.children[0].classList).toHaveLength(2);
  expect(el.children[0].classList[1]).toBe('fit-y');

  await embed(el, {
    autosize: {
      type: 'fit-y',
    },
  });
  expect(el.children[0].classList).toHaveLength(2);
  expect(el.children[0].classList[1]).toBe('fit-y');
});

test('add fix-x and fit-y class when needed', async () => {
  const el = document.createElement('div');
  await embed(el, {
    autosize: 'fit',
  });
  expect(el.children[0].classList).toHaveLength(3);
  expect(el.children[0].classList[1]).toBe('fit-x');
  expect(el.children[0].classList[2]).toBe('fit-y');

  await embed(el, {
    autosize: {
      type: 'fit',
    },
  });
  expect(el.children[0].classList).toHaveLength(3);
  expect(el.children[0].classList[1]).toBe('fit-x');
  expect(el.children[0].classList[2]).toBe('fit-y');
});

test('can access compiled Vega', async () => {
  const el = document.createElement('div');
  const result = await embed(el, vlSpec);
  expect(result.spec).toEqual(vlSpec);
  expect(result.vgSpec).toEqual(compile(vlSpec).spec);
});

test('does not mutate the input spec when Vega parses inline data', async () => {
  const spec = structuredClone(dateSpec);
  const el = document.createElement('div');
  const result = await embed(el, spec);

  expect(result.spec).toEqual(dateSpec);
  expect(result.vgSpec).toEqual(dateSpec);
});

test('View Source shows the unparsed spec', async () => {
  const el = document.createElement('div');
  await embed(el, structuredClone(dateSpec), {defaultStyle: false});

  let written = '';
  const openSpy = vi.spyOn(window, 'open').mockReturnValue({
    document: {
      write: (html: string) => (written = html),
      title: '',
    },
  } as any);
  const sourceLink = Array.from(el.querySelectorAll('a')).find((a) => a.textContent === 'View Source')!;

  sourceLink.click();

  const source = JSON.parse(written.match(/<code class="json">([\s\S]*)<\/code>/)![1]);
  expect(source.data[0].values[0].debut).toBe('2022-11-07');
  openSpy.mockRestore();
});

test('Open in Vega Editor receives the unparsed spec', async () => {
  const el = document.createElement('div');
  await embed(el, structuredClone(dateSpec), {defaultStyle: false});

  vi.useFakeTimers();
  const postMessage = vi.fn();
  const openSpy = vi.spyOn(window, 'open').mockReturnValue({postMessage} as any);

  try {
    const editorLink = Array.from(el.querySelectorAll('a')).find((a) => a.textContent === 'Open in Vega Editor')!;

    editorLink.click();
    vi.advanceTimersByTime(300);

    const message = postMessage.mock.calls[0][0];
    expect(JSON.parse(message.spec).data[0].values[0].debut).toBe('2022-11-07');
  } finally {
    openSpy.mockRestore();
    vi.useRealTimers();
  }
});

test('can patch Vega', async () => {
  const el = document.createElement('div');
  const result = await embed(el, vgSpec, {patch: [{op: 'add', path: '/description', value: 'Hello World!'}]});
  expect(vgSpec.description).toBeUndefined();
  expect(result.spec).toEqual(vgSpec);
  expect(result.vgSpec).not.toEqual(compile(vlSpec).spec);
  expect(result.vgSpec.description).toBe('Hello World!');
});

test('can patch compiled Vega', async () => {
  const el = document.createElement('div');
  const result = await embed(el, vlSpec, {patch: [{op: 'add', path: '/description', value: 'Hello World!'}]});
  expect(result.spec).toEqual(vlSpec);
  expect(result.vgSpec).not.toEqual(compile(vlSpec).spec);
  expect(result.vgSpec.description).toBe('Hello World!');
});

test('can patch compiled Vega signals', async () => {
  const el = document.createElement('div');
  const result = await embed(el, vlSpec, {patch: [{op: 'add', path: '/signals', value: [{name: 'mySignal'}]}]});
  const compiledVgSpec = compile(vlSpec).spec;
  expect(result.spec).toEqual(vlSpec);
  expect(result.vgSpec).not.toEqual(compiledVgSpec);
  expect(result.vgSpec.signals).toEqual((compiledVgSpec.signals ?? []).concat({name: 'mySignal'}));
});

test('can patch compiled Vega with a function', async () => {
  const el = document.createElement('div');
  const result = await embed(el, vlSpec, {
    patch: (spec) => ({...spec, description: 'Hello World!'}),
  });
  expect(result.spec).toEqual(vlSpec);
  expect(result.vgSpec).not.toEqual(compile(vlSpec).spec);
  expect(result.vgSpec.description).toBe('Hello World!');
});

test('guessMode from Vega schema', () => {
  expect(guessMode({$schema: 'https://vega.github.io/schema/vega/v6.json'}, testLogger, 'invalid' as Mode)).toBe(
    'vega',
  );
});

test('guessMode from Vega-Lite schema', () => {
  expect(guessMode({$schema: 'https://vega.github.io/schema/vega-lite/v6.json'}, testLogger, 'invalid' as Mode)).toBe(
    'vega-lite',
  );
});

test('guessMode from Vega-Lite spec', () => {
  const unitSpec: TopLevelSpec = {data: {values: []}, mark: 'bar', encoding: {}};
  const specs: TopLevelSpec[] = [
    unitSpec,
    {layer: []},
    {repeat: {}, spec: unitSpec} as any,
    {data: {values: []}, facet: {row: {field: 'foo', type: 'nominal'}}, spec: {mark: 'bar', encoding: {}}},
    {vconcat: []},
    {hconcat: []},
  ];

  for (const spec of specs) {
    expect(guessMode(spec, testLogger, 'invalid' as Mode)).toBe('vega-lite');
  }
});

test('guessMode from Vega spec', () => {
  expect(guessMode({marks: []}, testLogger, 'invalid' as Mode)).toBe('vega');
});

test('guessMode prefers provided mode', () => {
  expect(guessMode({signals: [], marks: []}, testLogger, 'vega-lite')).toBe('vega-lite');
  expect(guessMode({$schema: 'https://vega.github.io/schema/vega/v6.json'}, testLogger, 'vega-lite')).toBe('vega-lite');
});

test('guessMode without provided mode', () => {
  expect(guessMode({mark: 'bar'} as TopLevelSpec, testLogger)).toBe('vega-lite');
  expect(guessMode({marks: []}, testLogger)).toBe('vega');
});

test('guessMode defaults to Vega', () => {
  expect(guessMode({}, testLogger)).toBe('vega');
  expect(guessMode({}, testLogger, 'invalid' as Mode)).toBe('vega');
});

test('guessMode warns when mode and schema disagree', () => {
  const warnLogger = logger(vega.Warn);
  const warn = vi.spyOn(warnLogger, 'warn');
  guessMode({$schema: 'https://vega.github.io/schema/vega/v6.json'}, warnLogger, 'vega-lite');
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('mode argument sets Vega-Lite'));
});

test('guessMode does not warn when mode and schema agree', () => {
  const warnLogger = logger(vega.Warn);
  const warn = vi.spyOn(warnLogger, 'warn');
  guessMode({$schema: `https://vega.github.io/schema/vega/v${vega.version.split('.')[0]}.json`}, warnLogger, 'vega');
  expect(warn).not.toHaveBeenCalled();
});

test('guessMode warns about outdated schema version', () => {
  const warnLogger = logger(vega.Warn);
  const warn = vi.spyOn(warnLogger, 'warn');
  expect(guessMode({$schema: 'https://vega.github.io/schema/vega/v1.json'}, warnLogger)).toBe('vega');
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('The input spec uses Vega v1'));
});

test('can set locale', async () => {
  const el = document.createElement('div');
  const result = await embed(el, vlSpec, {
    formatLocale: {
      decimal: ',',
      thousands: '.',
    },
  });
  expect(result).toBeTruthy();
});

test('throws error when expressionFunction does not exist', async () => {
  const el = document.createElement('div');

  const getErrorFromEmbed = async () => {
    try {
      await embed(el, vlSpecCustomFunction);

      throw Error('No Thrown Error');
    } catch (e: any) {
      return e;
    }
  };

  const error = await getErrorFromEmbed();
  expect(error.message).toBe('Unrecognized function: simpleFunction');
});

test('can set and use expressionFunctions', async () => {
  const el = document.createElement('div');
  const result = await embed(el, vlSpecCustomFunction, {
    expressionFunctions: {
      simpleFunction: () => {
        return 'test';
      },
      functionWithVisitor: {
        fn: () => {
          return 'test';
        },
        visitor: () => {
          return 'test';
        },
      },
    },
  });
  expect(result).toBeTruthy();
});

test('can set tooltip theme', async () => {
  const el = document.createElement('div');
  const result = await embed(el, vlSpec, {
    tooltip: {
      theme: 'dark',
    },
  });
  expect(result).toBeTruthy();
});

test('can set ast option', async () => {
  const el = document.createElement('div');
  const result = await embed(el, vlSpec, {
    ast: true,
  });
  expect(result).toBeTruthy();
});

test('can set expr option', async () => {
  const el = document.createElement('div');
  const result = await embed(el, vlSpec, {
    expr: expressionInterpreter,
  });
  expect(result).toBeTruthy();
});

test('can change i18n strings', async () => {
  const el = document.createElement('div');
  await embed(el, vlSpec, {
    actions: true,
    i18n: {COMPILED_ACTION: 'foo', EDITOR_ACTION: 'bar', PNG_ACTION: 'baz', SOURCE_ACTION: 'qux', SVG_ACTION: 'quux'},
  });

  const ctrl = el.children[1].children[1];
  const ctrlChildren = ctrl.children;

  expect(ctrl.childElementCount).toBe(5);
  expect(ctrlChildren[0].textContent).toBe('quux');
  expect(ctrlChildren[1].textContent).toBe('baz');
  expect(ctrlChildren[2].textContent).toBe('qux');
  expect(ctrlChildren[3].textContent).toBe('foo');
  expect(ctrlChildren[4].textContent).toBe('bar');
});

test('can set hover arguments', async () => {
  const hoverSpy = vi.spyOn(View.prototype, 'hover');

  const el = document.createElement('div');

  // Hover disabled by default
  await embed(el, vlSpec);
  expect(hoverSpy).not.toHaveBeenCalled();
  hoverSpy.mockReset();

  await embed(el, vlSpec, {
    hover: true,
  });
  expect(hoverSpy).toHaveBeenCalledWith(undefined, undefined);
  hoverSpy.mockReset();

  // Hover enabled by default
  await embed(el, vgSpec);
  expect(hoverSpy).toHaveBeenCalledWith(undefined, undefined);
  hoverSpy.mockReset();

  await embed(el, vgSpec, {
    hover: false,
  });
  expect(hoverSpy).not.toHaveBeenCalled();
  hoverSpy.mockReset();

  await embed(el, vgSpec, {
    hover: {
      hoverSet: 'enter',
    },
  });
  expect(hoverSpy).toHaveBeenCalledWith('enter', undefined);
  hoverSpy.mockReset();

  await embed(el, vgSpec, {
    hover: {
      updateSet: 'exit',
    },
  });
  expect(hoverSpy).toHaveBeenCalledWith(undefined, 'exit');
  hoverSpy.mockReset();

  hoverSpy.mockRestore();
});

test('Should warn about incompatible Vega and Vega-Lite versions', async () => {
  const el = document.createElement('div');

  const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});

  await embed(
    el,
    {
      $schema: 'https://vega.github.io/schema/vega-lite/v2.json',
      mark: 'bar',
      encoding: {},
    },
    {},
  );

  await embed(
    el,
    {
      // should not cause a warning
      $schema: 'https://vega.github.io/schema/vega-lite/v6.json',
      mark: 'bar',
      encoding: {},
    },
    {},
  );

  await embed(
    el,
    {
      $schema: 'https://vega.github.io/schema/vega/v4.json',
    },
    {},
  );

  expect(spy.mock.calls).toEqual([
    ['WARN', `The input spec uses Vega-Lite v2, but the current version of Vega-Lite is v${vl.version}.`],
    ['WARN', `The input spec uses Vega v4, but the current version of Vega is v${vega.version}.`],
  ]);

  spy.mockRestore();
});

test('can set loader', async () => {
  const el = document.createElement('div');
  const result = await embed(el, vlSpec, {
    loader: {
      target: '_blank',
    },
  });
  expect(result).toBeTruthy();
  expect((result.view as any)._loader.options).toEqual({
    target: '_blank',
  });
});

test('can set loader via usermeta', async () => {
  const el = document.createElement('div');
  const result = await embed(el, {
    ...vlSpec,
    usermeta: {
      embedOptions: {
        loader: {
          target: '_blank',
        },
      },
    },
  });
  expect(result).toBeTruthy();
  expect(result.embedOptions.loader).toEqual({
    target: '_blank',
  });
  expect((result.view as any)._loader.options).toEqual({
    target: '_blank',
  });
});

test('adopts the built-in style once per shadow root and preserves page styles', async () => {
  const root = document.createElement('div').attachShadow({mode: 'open'});
  const pageSheet = new CSSStyleSheet();
  Object.defineProperty(root, 'adoptedStyleSheets', {value: [pageSheet], writable: true});
  const el = root.appendChild(document.createElement('div'));
  const options = {tooltip: false};

  (await embed(el, vlSpec, {...options, defaultStyle: false})).finalize();
  expect(root.adoptedStyleSheets).toHaveLength(1);
  (await embed(el, vlSpec, options)).finalize();
  (await embed(el, vlSpec, options)).finalize();

  expect(root.querySelector('style')).toBeNull();
  const sheets = root.adoptedStyleSheets;
  expect(sheets).toHaveLength(2);
  expect(sheets[0]).toBe(pageSheet);
  expect(sheets[1].cssRules[0].cssText).toContain('.vega-embed');
});

test('respects an existing style element when adoption is available', async () => {
  const root = document.createElement('div').attachShadow({mode: 'open'});
  Object.defineProperty(root, 'adoptedStyleSheets', {value: [], writable: true});
  const style = root.appendChild(document.createElement('style'));
  style.id = 'vega-embed-style';
  const el = root.appendChild(document.createElement('div'));
  (await embed(el, vlSpec)).finalize();
  expect(root.getElementById(style.id)).toBe(style);
  expect(root.adoptedStyleSheets).toHaveLength(0);
});

test('renders the chart without inline styles when adoption is unavailable', async () => {
  const root = document.createElement('div').attachShadow({mode: 'open'});
  Object.defineProperty(root, 'adoptedStyleSheets', {value: undefined});
  const el = root.appendChild(document.createElement('div'));
  const {finalize} = await embed(el, vlSpec);
  expect(el.querySelector('.chart-wrapper svg')).not.toBeNull();
  expect(root.querySelector('style')).toBeNull();
  finalize();
});

test('cannot set style via usermeta', async () => {
  const el = document.createElement('div');
  const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const result = await embed(el, {
    ...vlSpec,
    usermeta: {
      embedOptions: {
        defaultStyle: 'body {color: red}',
      },
    },
  });
  expect(result).toBeTruthy();
  expect(result.embedOptions.defaultStyle).toBeUndefined();
  spy.mockRestore();
});

test('ignores unsupported embedOptions in usermeta', async () => {
  const el = document.createElement('div');
  const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const result = await embed(
    el,
    {
      ...vlSpec,
      usermeta: {
        embedOptions: {
          sourceHeader: '<style></style>',
          sourceFooter: '<footer></footer>',
          editorUrl: 'https://example.com/editor/',
          bind: '#controls',
          actions: true,
          ast: false,
        },
      },
    },
    {actions: false, ast: true},
  );
  expect(result.embedOptions.sourceHeader).toBeUndefined();
  expect(result.embedOptions.sourceFooter).toBeUndefined();
  expect(result.embedOptions.editorUrl).toBeUndefined();
  expect(result.embedOptions.bind).toBeUndefined();
  expect(result.embedOptions.actions).toBe(false);
  expect(result.embedOptions.ast).toBe(true);
  spy.mockRestore();
});

test('usermeta cannot override host-set options', async () => {
  const el = document.createElement('div');
  const result = await embed(
    el,
    {
      ...vlSpec,
      usermeta: {
        embedOptions: {
          logLevel: 99,
          defaultStyle: false,
          loader: {target: '_blank'},
        },
      },
    },
    {logLevel: vega.None, defaultStyle: true, loader: {}},
  );
  expect(result.embedOptions.logLevel).toBe(vega.None);
  expect(result.embedOptions.defaultStyle).toBe(true);
  expect(result.embedOptions.loader).toEqual({});
});

test('can only set allowed tooltip options via usermeta', async () => {
  const el = document.createElement('div');
  const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const result = await embed(
    el,
    {
      ...vlSpec,
      usermeta: {
        embedOptions: {
          tooltip: {
            id: 'tooltip',
            maxDepth: 2,
            offsetX: 'not a number',
            position: ['top', 'left'],
          },
        },
      },
    },
    {actions: false},
  );
  expect(result.embedOptions.tooltip).toEqual({maxDepth: 2, position: ['top', 'left']});
  spy.mockRestore();
});

test('renders source view content as text', async () => {
  const label = '<b>label</b>';
  const el = document.createElement('div');
  await embed(el, {
    data: {values: [{a: label, b: 1}]},
    mark: 'bar',
    encoding: {x: {field: 'a', type: 'nominal'}, y: {field: 'b', type: 'quantitative'}},
  });

  const iframe = document.createElement('iframe');
  document.body.appendChild(iframe);
  const openSpy = vi.spyOn(window, 'open').mockReturnValue(iframe.contentWindow);

  const sourceLink = [...el.querySelectorAll<HTMLAnchorElement>('.vega-actions a')].find(
    (a) => a.text === 'View Source',
  );
  sourceLink?.click();

  expect(iframe.contentDocument?.querySelector('pre > code.json')?.textContent).toContain(label);
  openSpy.mockRestore();
  iframe.remove();
});

test.each([5, {svg: 2, png: 5}, {svg: 2}, {png: 5}])('can set scaleFactor', async (scaleFactor) => {
  const el = document.createElement('div');
  const result = await embed(el, vlSpec, {
    scaleFactor,
  });
  expect(result).toBeTruthy();
});

test('can set logLevel', async () => {
  const el = document.createElement('div');
  const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const logLevel = vega.None;

  const faultySpec = {
    encoding: {text: {datum: 0}},
    mark: 'point',
  } as TopLevelSpec;

  const faultyVgSpec = {
    $schema: 'https://vega.github.io/schema/vega/v6.json',
    data: [{url: 'data/cars2.json'}],
  } as VgSpec;

  await embed(
    el,
    {
      $schema: '$schema": "https://vega.github.io/schema/vega-lite/v1.json',
      mark: 'bar',
    },
    {logLevel},
  );

  await embed(el, faultySpec, {logLevel});

  await embed(el, {
    ...faultySpec,
    usermeta: {
      embedOptions: {
        logLevel,
      },
    },
  });

  await embed(el, faultyVgSpec, {logLevel});

  expect(spy.mock.calls).toEqual([]);
  spy.mockRestore();
});

test('can set custom logger', async () => {
  const el = document.createElement('div');
  const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const spec = {
    $schema: '$schema": "https://vega.github.io/schema/vega-lite/v1.json',
    mark: 'bar',
  };

  const customLogger = logger();
  customLogger.warn = () => {
    if (customLogger.level() >= vega.Warn) console.warn('test');
    return customLogger;
  };

  // should log nothing
  await embed(el, spec, {logger: customLogger});

  // should log 'test'
  await embed(el, spec, {logger: customLogger, logLevel: vega.Warn});

  expect(spy.mock.calls).toEqual([['test']]);

  spy.mockRestore();
});
