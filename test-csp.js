/* global vegaEmbed */
vegaEmbed(
  '#vis',
  {
    $schema: 'https://vega.github.io/schema/vega-lite/v6.json',
    data: {
      values: [
        {a: 'A', b: 28},
        {a: 'B', b: 55},
        {a: 'C', b: 43},
      ],
    },
    mark: {type: 'bar', tooltip: true},
    encoding: {
      x: {field: 'a', type: 'nominal'},
      y: {field: 'b', type: 'quantitative'},
    },
  },
  {ast: true},
);
