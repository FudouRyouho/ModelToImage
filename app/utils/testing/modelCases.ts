/** Hard-to-import models, kept as source so the fixtures stay small and reviewable. */
export interface ModelCase {
  name: string;
  files: Record<string, Uint8Array | string>;
  /** Import error code; absent when the package must load. */
  error?: string;
  /** Message of a package that imports and then fails to load. */
  loadError?: RegExp;
}

const png = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  ),
  (char) => char.charCodeAt(0),
);

interface CubeOptions {
  size?: number;
  normals?: boolean;
  library?: string;
  smooth?: boolean;
}

/** A cube made of six quads, with UVs and one material when a library is given. */
function cube({
  size = 1,
  normals = true,
  library,
  smooth = false,
}: CubeOptions = {}): string {
  const half = size / 2;
  const corners = [-half, half].flatMap((z) =>
    [-half, half].flatMap((y) => [-half, half].map((x) => `v ${x} ${y} ${z}`)),
  );
  const faces = [
    { corners: [1, 3, 4, 2], normal: '0 0 -1' },
    { corners: [5, 6, 8, 7], normal: '0 0 1' },
    { corners: [1, 2, 6, 5], normal: '0 -1 0' },
    { corners: [3, 7, 8, 4], normal: '0 1 0' },
    { corners: [1, 5, 7, 3], normal: '-1 0 0' },
    { corners: [2, 4, 8, 6], normal: '1 0 0' },
  ];
  return [
    ...(library ? [`mtllib ${library}`] : []),
    ...corners,
    'vt 0 0',
    'vt 1 0',
    'vt 1 1',
    'vt 0 1',
    ...(normals ? faces.map(({ normal }) => `vn ${normal}`) : []),
    ...(library ? ['usemtl body'] : []),
    ...(smooth ? ['s 1'] : []),
    ...faces.map(
      (face, index) =>
        `f ${face.corners
          .map((v, uv) => `${v}/${uv + 1}${normals ? `/${index + 1}` : ''}`)
          .join(' ')}`,
    ),
  ].join('\n');
}

const material = (map?: string) =>
  ['newmtl body', 'Kd 0.8 0.8 0.8', ...(map ? [`map_Kd ${map}`] : [])].join(
    '\n',
  );

export const MODEL_CASES: ModelCase[] = [
  { name: 'OBJ without MTL', files: { 'model.obj': cube() } },
  {
    name: 'OBJ without normals',
    files: { 'model.obj': cube({ normals: false }) },
  },
  {
    name: 'OBJ with MTL and without normals',
    files: {
      'model.obj': cube({ normals: false, library: 'model.mtl' }),
      'model.mtl': material(),
    },
  },
  {
    name: 'smooth group without normals',
    files: { 'model.obj': cube({ normals: false, smooth: true }) },
  },
  { name: 'very large model', files: { 'model.obj': cube({ size: 1e6 }) } },
  { name: 'very small model', files: { 'model.obj': cube({ size: 1e-6 }) } },
  {
    name: 'nested folders',
    files: {
      'a/b/c/model.obj': cube({ library: '../materials/model.mtl' }),
      'a/b/materials/model.mtl': material('../textures/body.png'),
      'a/b/textures/body.png': png,
    },
  },
  {
    name: 'non-ASCII names',
    files: {
      'modelo ñandú/señal.obj': cube({ library: 'materiál.mtl' }),
      'modelo ñandú/materiál.mtl': material('텍스처.png'),
      'modelo ñandú/텍스처.png': png,
    },
  },
  {
    name: 'decomposed (NFD) names',
    files: { 'sen\u0303al.obj': cube() },
    error: 'UNSAFE_PATH',
  },
  {
    name: 'same texture name in two folders',
    files: {
      'model.obj': cube({ library: 'model.mtl' }),
      'model.mtl': material('a/body.png'),
      'a/body.png': png,
      'b/body.png': png,
    },
  },
  {
    name: 'texture names differing only in case',
    files: {
      'model.obj': cube({ library: 'model.mtl' }),
      'model.mtl': material('body.png'),
      'body.png': png,
      'Body.png': png,
    },
    error: 'PATH_COLLISION',
  },
  {
    name: 'missing texture',
    files: {
      'model.obj': cube({ library: 'model.mtl' }),
      'model.mtl': material('absent.png'),
    },
    error: 'RESOURCE_NOT_FOUND',
  },
  {
    name: 'corrupt texture',
    files: {
      'model.obj': cube({ library: 'model.mtl' }),
      'model.mtl': material('body.png'),
      'body.png': 'not a PNG',
    },
    loadError: /Failed to load model resource: body\.png/,
  },
  {
    name: 'OBJ without geometry',
    files: { 'model.obj': '# empty' },
    loadError: /no geometry/,
  },
];
