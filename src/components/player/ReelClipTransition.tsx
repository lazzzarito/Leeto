import { createElement, isValidElement, useEffect, useRef, useState, type ReactNode } from 'react';

export type ReelClipDirection = 'up' | 'down';

interface ReelClipTransitionProps {
  direction: ReelClipDirection | null;
  animate: boolean;
  clipKey?: string;
  children: ReactNode;
}

const TRANSITION_MS = 250;

/** Copia inerte del clip anterior: sin kineticRef para no secuestrar el playhead entrante. */
function staticCopy(node: ReactNode): ReactNode {
  if (Array.isArray(node)) return node.map(staticCopy);
  if (!isValidElement(node)) return node;
  const source = node.props as Record<string, unknown>;
  const props: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(source)) {
    if (name !== 'kineticRef') props[name] = value;
  }
  if ('children' in props) props.children = staticCopy(props.children as ReactNode);
  if (node.key !== null) props.key = node.key;
  // createElement (y no cloneElement) para que kineticRef no llegue a la copia.
  return createElement(node.type as never, props as never);
}

/** Desliza el clip saliente en sentido opuesto al entrante durante el cambio de fragmento. */
export default function ReelClipTransition({
  direction,
  animate,
  clipKey,
  children,
}: ReelClipTransitionProps) {
  const [pending, setPending] = useState<{ children: ReactNode } | null>(null);
  const [outgoing, setOutgoing] = useState<ReactNode>(null);
  const [animating, setAnimating] = useState(false);
  const previousRef = useRef<{ key?: string; children: ReactNode }>({ key: clipKey, children });
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Los efectos del hijo corren antes que los del padre: guardamos el saliente
  // aquí y arrancamos la animación cuando llega la dirección calculada arriba.
  useEffect(() => {
    const previous = previousRef.current;
    previousRef.current = { key: clipKey, children };
    if (previous.key === undefined || clipKey === undefined || previous.key === clipKey) {
      setPending(null);
      return;
    }
    if (animate) setPending({ children: previous.children });
    // children/animate se leen del render actual; solo la clave dispara el cambio.
  }, [clipKey]);

  useEffect(() => {
    if (!pending || !animate || direction === null) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    setOutgoing(staticCopy(pending.children));
    setAnimating(true);
    setPending(null);
    timerRef.current = setTimeout(() => {
      timerRef.current = undefined;
      setOutgoing(null);
      setAnimating(false);
    }, TRANSITION_MS);
  }, [pending, direction, animate]);

  // Si no hay dirección (hidratación, cambio de libro) o el movimiento está
  // reducido, se muestra el clip entrante sin animar en lugar de dejarlo oculto.
  useEffect(() => {
    if (pending && (!animate || direction === null)) setPending(null);
  }, [pending, animate, direction]);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  const active = animating && animate && direction !== null;
  // Durante el render en que cambia la clave, el effect aún no ha guardado el
  // saliente: ocultamos el entrante para que no se vea antes de la animación.
  const isNewClip =
    previousRef.current.key !== undefined && clipKey !== undefined && previousRef.current.key !== clipKey;
  const waiting =
    animate &&
    (isNewClip || pending !== null || (outgoing !== null && !animating));
  return (
    <div className="absolute inset-0">
      {/* `absolute inset-0` es imprescindible: el transform de la animación
          convierte este nodo en containing block de los hijos absolutos. Sin
          altura completa, el texto salta arriba durante la animación. */}
      <div
        key={clipKey}
        className={[
          'absolute inset-0',
          active ? `reel-clip-in-${direction}` : '',
          waiting ? 'opacity-0' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        {children}
      </div>
      {outgoing !== null && (
        <div
          aria-hidden="true"
          className={
            active
              ? `pointer-events-none absolute inset-0 reel-clip-out-${direction}`
              : 'pointer-events-none absolute inset-0'
          }
        >
          {outgoing}
        </div>
      )}
    </div>
  );
}
