import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import {
  Button,
  EmptyState,
  ListDetail,
  LoadFailed,
  Spinner,
  useApi,
  useLeave,
  usePlugins,
} from '@petalbot/ui-sdk';
import { loadOverlays, type OverlayToken } from '../app/endpoints.ts';
import { OwnerOnly } from '../app/OwnerOnly.tsx';
import { overlaysKey } from './keys.ts';
import { NewOverlayDialog } from './NewOverlayDialog.tsx';
import { OverlayDetail } from './OverlayDetail.tsx';
import { OverlayList } from './OverlayList.tsx';
import { TokenDialog } from './TokenDialog.tsx';
import styles from './overlays.module.css';
import { PageHeader } from '../shell/PageHeader.tsx';

interface ShownUrl {
  readonly title: string;
  readonly url: string;
}

export function OverlaysPage() {
  return (
    <OwnerOnly>
      <OverlaysContent />
    </OwnerOnly>
  );
}

function OverlaysContent() {
  const api = useApi();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { instanceId } = useParams({ strict: false });
  const plugins = usePlugins();
  // Declared overlays come from running plugins: refetch when that set changes.
  const running = [...plugins.values()]
    .filter((info) => info.state === 'running')
    .map((info) => info.id)
    .sort()
    .join(',');
  const query = useQuery({
    queryKey: [...overlaysKey, running],
    queryFn: () => loadOverlays(api),
  });
  const [creating, setCreating] = useState(false);
  const [shown, setShown] = useState<ShownUrl | null>(null);
  // Bumped when a draft is discarded, so the detail starts over from the stored instance.
  const [generation, setGeneration] = useState(0);
  // Bumped after creating or deleting: the focus goes to the shown detail.
  const [focusRequest, setFocusRequest] = useState(0);
  const guard = useLeave();

  const created = (token: OverlayToken): void => {
    setCreating(false);
    setFocusRequest((current) => current + 1);
    setShown({ title: `${token.instance.name} is ready`, url: token.url });
    void queryClient.invalidateQueries({ queryKey: overlaysKey });
    void navigate({ to: '/admin/overlays/$instanceId', params: { instanceId: token.instance.id } });
  };

  let content: ReactNode;
  if (query.data === undefined) {
    content = query.isError ? (
      <LoadFailed
        what="overlays"
        onRetry={() => {
          void query.refetch();
        }}
      />
    ) : (
      <Spinner label="Loading overlays" />
    );
  } else if (query.data.instances.length === 0) {
    content = (
      <EmptyState title="No overlay instances">
        {query.data.overlays.length > 0
          ? 'Create one instance for each OBS browser source.'
          : 'No running plugin declares an overlay.'}
      </EmptyState>
    );
  } else {
    const selected = query.data.instances.find((instance) => instance.id === instanceId);
    let detail: ReactNode;
    if (selected) {
      detail = (
        <OverlayDetail
          key={`${selected.id}:${String(generation)}`}
          instance={selected}
          declared={query.data.overlays.find(
            (overlay) =>
              overlay.pluginId === selected.pluginId && overlay.overlay === selected.overlay,
          )}
          onUrl={(title, url) => {
            setShown({ title, url });
          }}
          onDeleted={() => {
            setFocusRequest((current) => current + 1);
          }}
        />
      );
    } else if (instanceId !== undefined && query.isFetching) {
      detail = <Spinner label="Loading the instance" />;
    } else {
      detail = (
        <EmptyState
          title={instanceId === undefined ? 'Select an instance' : 'This instance no longer exists'}
        />
      );
    }
    content = (
      <ListDetail
        showDetail={instanceId !== undefined}
        focusRequest={focusRequest}
        backLabel="Overlays"
        onBack={() => {
          // The route change goes through the panel's leave guard.
          void navigate({ to: '/admin/overlays' });
        }}
        list={<OverlayList instances={query.data.instances} selected={selected?.id} />}
        detail={detail}
      />
    );
  }

  return (
    <div className={styles.page}>
      <PageHeader title="Overlays" pinKey="/admin/overlays">
        <Button
          variant="primary"
          icon={Plus}
          disabled={!query.data || query.data.overlays.length === 0}
          onClick={() => {
            // Creating opens the new instance: ask first while this one has unsaved changes.
            guard.leave((outcome) => {
              if (outcome === 'discarded') setGeneration((current) => current + 1);
              setCreating(true);
            });
          }}
        >
          New instance
        </Button>
      </PageHeader>
      {content}
      {creating && query.data ? (
        <NewOverlayDialog
          overlays={query.data.overlays}
          onCancel={() => {
            setCreating(false);
          }}
          onCreated={created}
        />
      ) : null}
      {shown ? (
        <TokenDialog
          title={shown.title}
          url={shown.url}
          onClose={() => {
            setShown(null);
          }}
        />
      ) : null}
    </div>
  );
}
