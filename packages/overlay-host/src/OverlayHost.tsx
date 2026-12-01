import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { Component, useLayoutEffect, useRef, type ReactNode } from 'react';
import { ConnectionProvider, useStore, type PetalConnection } from '@petalbot/ui-sdk';
import type { OverlayRuntime } from './runtime.ts';
import { applyTheme } from './theme.ts';

export interface OverlayHostProps {
  readonly connection: PetalConnection;
  readonly runtime: OverlayRuntime;
  readonly queryClient: QueryClient;
}

/** Renders the overlay on a transparent page, or nothing. Never an error message on stream. */
export function OverlayHost({ connection, runtime, queryClient }: OverlayHostProps) {
  const session = useStore(connection.state, (state) => state.overlay);
  const view = useStore(runtime.state, (state) => state.view);
  // 'ended': the token was revoked or rotated. Stale data must not stay on stream.
  const ended = useStore(connection.state, (state) => state.status === 'ended');
  const theme = session?.theme;
  const applied = useRef<Readonly<Record<string, string>>>({});
  // Before the browser paints, so an overlay never shows a frame without its tokens.
  useLayoutEffect(() => {
    if (theme === undefined) return;
    applyTheme(document.documentElement, theme, applied.current);
    applied.current = theme;
  }, [theme]);
  if (ended || session === undefined || view.status !== 'ready') return null;
  const { definition } = view;
  const parsed = definition.config.safeParse(session.config);
  if (!parsed.success) {
    console.error(
      `PetalBot: the config of this instance does not fit ${definition.pluginId}/${definition.name}; change it in Admin > Overlays`,
      parsed.error.issues,
    );
    return null;
  }
  const Overlay = definition.component;
  // The hello frame sets the identity before the overlay session, so it is here by now.
  const identity = connection.identity;
  const instanceId = identity?.kind === 'overlay' ? identity.instanceId : '';
  const preview = identity?.kind === 'overlay' && identity.preview;
  return (
    <QueryClientProvider client={queryClient}>
      <ConnectionProvider connection={connection}>
        <OverlayBoundary name={`${definition.pluginId}/${definition.name}`} config={session.config}>
          <Overlay config={parsed.data} instanceId={instanceId} preview={preview} />
        </OverlayBoundary>
      </ConnectionProvider>
    </QueryClientProvider>
  );
}

interface BoundaryProps {
  readonly name: string;
  /** A new config (another object) gives a crashed overlay another try. */
  readonly config: unknown;
  readonly children: ReactNode;
}

interface BoundaryState {
  readonly failed: boolean;
  readonly config: unknown;
}

/**
 * A crashing overlay renders nothing (until its config changes or the page reloads), never an
 * error on stream.
 */
class OverlayBoundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { failed: false, config: this.props.config };

  static getDerivedStateFromError(): Partial<BoundaryState> {
    return { failed: true };
  }

  static getDerivedStateFromProps(
    props: BoundaryProps,
    state: BoundaryState,
  ): Partial<BoundaryState> | null {
    return props.config === state.config ? null : { failed: false, config: props.config };
  }

  override componentDidCatch(error: unknown): void {
    console.error(`PetalBot: the overlay ${this.props.name} crashed`, error);
  }

  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}
