import { describe, expect, it } from 'vitest';
import { sanitizeBlockHtml, sanitizeCss } from './sanitize';

describe('sanitizeBlockHtml', () => {
  it('conserva el texto alrededor del marcado en línea', () => {
    expect(sanitizeBlockHtml('Texto <strong>importante</strong> final.')).toBe(
      'Texto <strong>importante</strong> final.',
    );
  });

  it('sanea los hijos promovidos de contenedores no permitidos', () => {
    const html = '<section><a href="javascript:alert(1)">x</a><script>alert(2)</script></section>';
    const result = sanitizeBlockHtml(html) ?? '';
    expect(result).not.toContain('javascript:');
    expect(result).not.toContain('alert(2)');
  });

  it('permite secciones y artículos del EPUB3', () => {
    const result = sanitizeBlockHtml('<section><p>Hola</p></section>') ?? '';
    expect(result).toContain('<section>');
    expect(result).toContain('<p>Hola</p>');
  });

  it('conserva anclas internas con ids con prefijo', () => {
    const result = sanitizeBlockHtml('<p id="nota.1">Texto <a href="#nota.1">ver</a></p>') ?? '';
    expect(result).toContain('id="leeto-nota_1"');
    expect(result).toContain('href="#leeto-nota_1"');
  });

  it('descarta imágenes: el parser las convierte en bloques propios', () => {
    expect(sanitizeBlockHtml('<p>Texto <img src="x.png" alt="x"> fin</p>')).toBe(
      '<p>Texto  fin</p>',
    );
  });
});

describe('sanitizeCss', () => {
  it('limita las reglas al contenedor de lectura', () => {
    expect(sanitizeCss('body p { color: red; }')).toBe('.leeto-original p { color: red }');
  });

  it('no rompe selectores con comas internas', () => {
    expect(sanitizeCss('p:not(.a, .b) { color: red; }')).toBe(
      '.leeto-original p:not(.a, .b) { color: red }',
    );
  });

  it('rechaza !important con espacios y escapes', () => {
    expect(sanitizeCss('p { color: red ! important; }')).toBe('');
    expect(sanitizeCss('p { color: u\\72l(x); }')).toBe('');
  });

  it('descarta reglas con url y @import', () => {
    expect(sanitizeCss('@import url(x.css); p { background: url(x.png); }')).toBe('');
  });
});
