// Precio de los artículos del catálogo: número en € o texto libre.

/** Textos que se sugieren al elegir «Texto» en vez de precio. */
export const SUGERENCIAS_PRECIO_TEXTO = [
  'Consultar en tienda',
  'Consultar precio',
  'Pedir presupuesto',
  'Según peso',
  'Precio variable',
  'Gratis'
];

export const MAX_PRECIO_TEXTO = 40;

/** true si el artículo usa un texto («Consultar en tienda») en lugar de precio. */
export const tienePrecioTexto = (prod) =>
  typeof prod?.precioTexto === 'string' && prod.precioTexto.trim() !== '';
