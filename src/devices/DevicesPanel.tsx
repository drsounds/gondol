import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Badge, Card, Input, Select } from "../design-system/bungalow-79d923";
import { ActionMenu } from "../entities/ActionMenu";
import { EntitySheet } from "../entities/EntitySheet";
import { FormActions } from "../entities/FormActions";
import { entityKey, findByEntityKey } from "../entities/slugs";
import { useI18n, type MessageKey } from "../i18n/i18n";
import { useEntityModal } from "../navigation/useEntityModal";
import { EmptyState } from "../shell/EmptyState";
import { SkeletonTable } from "../shell/Skeleton";
import { supabase } from "../supabase/client";
import type { Json } from "../supabase/types";
import { useTheme } from "../theme/theme";
import { useAccentColor } from "../theme/accentColor";
import { useUserTheme, type SavedTheme } from "../theme/userTheme";
import { deviceAppearanceOf, type DeviceAppearance } from "../theme/useUserThemeSync";
import { updateCurrentDevice, useCurrentDevice, type Device } from "./device";
import { devicesQueryKey, useDevices } from "./useDevices";

/**
 * Account › Devices: every device the account has been used on (devices/device.ts), newest first,
 * with this one marked. Each can be renamed, given an appearance of its own or set back to the
 * account's, and removed (a device still in use comes back the next time it opens the app).
 *
 * The edit sheet is a routed EntitySheet at `${basePath}/<device>/edit`; the app adds that route.
 */

/** What the style picker can set a device to: the account's, a copy of this device's, or a saved theme. */
type StyleChoice = "account" | "own" | "copy" | `saved:${string}`;

const DAY_MS = 24 * 60 * 60 * 1000;

function useLastSeen() {
  const { t, intlLocale: locale } = useI18n();
  return (iso: string) => {
    const at = new Date(iso);
    const ago = Date.now() - at.getTime();
    if (ago < 5 * 60 * 1000) return t("devices.activeNow");
    const day = at.toLocaleDateString(locale, { day: "numeric", month: "short", year: ago > 300 * DAY_MS ? "numeric" : undefined });
    const time = at.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
    return ago < DAY_MS ? time : `${day} ${time}`;
  };
}

function kindLabel(t: (key: MessageKey) => string, device: Device) {
  return [t(`devices.platform.${device.platform}` as MessageKey), t(`devices.formFactor.${device.form_factor}` as MessageKey)].join(" · ");
}

export function DevicesPanel({ basePath = "/account/devices" }: { basePath?: string }) {
  const { t, intlLocale: locale } = useI18n();
  const queryClient = useQueryClient();
  const modal = useEntityModal(basePath);
  const devicesQuery = useDevices();
  const devices = devicesQuery.data ?? [];
  const thisDevice = useCurrentDevice();
  const lastSeen = useLastSeen();
  const { theme: mode } = useTheme();
  const { accentColor } = useAccentColor();
  const { engine, userTheme, savedThemes } = useUserTheme();
  const here: DeviceAppearance = deviceAppearanceOf({ mode, accentColor, engine, theme: userTheme, savedThemes });

  const editing = modal.mode === "edit" ? findByEntityKey(devices, modal.id) : undefined;
  const [name, setName] = useState("");
  const [style, setStyle] = useState<StyleChoice>("account");

  useEffect(() => {
    if (!editing) return;
    setName(editing.name);
    setStyle(editing.appearance ? "own" : "account");
  }, [editing?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = () => queryClient.invalidateQueries({ queryKey: devicesQueryKey });

  /** The appearance a style choice gives a device (undefined keeps what it has). */
  async function appearanceFor(device: Device, choice: StyleChoice): Promise<DeviceAppearance | null | undefined> {
    if (choice === "account") return null;
    if (choice === "copy") return here;
    if (choice.startsWith("saved:")) {
      const saved = savedThemes.find((s: SavedTheme) => `saved:${s.id}` === choice);
      return saved ? { mode: here.mode, accentColor: null, engine: "advanced", theme: saved.theme } : undefined;
    }
    // "own": keep the device's own, or start it from the account's appearance (so nothing changes
    // until it's restyled there).
    if (device.appearance) return undefined;
    if (device.id === thisDevice?.id) return here;
    const { data } = await supabase.from("user_themes").select("mode, accent_color, engine, theme").eq("user_id", device.user_id).maybeSingle();
    return data
      ? { mode: (data.mode as DeviceAppearance["mode"]) ?? "system", accentColor: data.accent_color, engine: data.engine as DeviceAppearance["engine"], theme: (data.theme ?? {}) as DeviceAppearance["theme"] }
      : { ...here };
  }

  const save = useMutation({
    mutationFn: async ({ device, patch }: { device: Device; patch: { name?: string; style?: StyleChoice } }) => {
      const update: { name?: string; appearance?: Json | null } = {};
      if (patch.name !== undefined) update.name = patch.name.trim();
      if (patch.style !== undefined) {
        const appearance = await appearanceFor(device, patch.style);
        if (appearance !== undefined) update.appearance = appearance as unknown as Json | null;
      }
      if (Object.keys(update).length === 0) return device;
      const { data, error } = await supabase.from("devices").update(update).eq("id", device.id).select("*").single();
      if (error) throw error;
      return data as unknown as Device;
    },
    onSuccess: (row) => {
      // This device switches to (or from) its own appearance at once (useUserThemeSync).
      updateCurrentDevice(row);
      void refresh();
    },
  });

  const remove = useMutation({
    mutationFn: async (device: Device) => {
      const { error } = await supabase.from("devices").delete().eq("id", device.id);
      if (error) throw error;
    },
    onSuccess: () => {
      modal.close();
      void refresh();
    },
  });

  function confirmRemove(device: Device) {
    const message = device.id === thisDevice?.id ? t("devices.confirmRemoveThis") : t("devices.confirmRemove", { name: device.name });
    if (window.confirm(message)) remove.mutate(device);
  }

  function styleLabel(device: Device) {
    return device.appearance ? t("devices.style.own") : t("devices.style.account");
  }

  const preview = editing ? (
    <div className="entity-preview">
      <div>
        <div className="entity-preview__kind">{kindLabel(t, editing)}</div>
        <div className="entity-preview__label">{name.trim() || editing.name}</div>
      </div>
      <div className="entity-preview__amount">{lastSeen(editing.last_seen_at)}</div>
      <dl className="entity-preview__meta">
        {editing.os ? (
          <div>
            <dt>{t("devices.os")}</dt>
            <dd>{editing.os}</dd>
          </div>
        ) : null}
        {editing.browser ? (
          <div>
            <dt>{t("devices.browser")}</dt>
            <dd>{editing.browser}</dd>
          </div>
        ) : null}
        <div>
          <dt>{t("devices.style")}</dt>
          <dd>{t(style === "account" ? "devices.style.account" : "devices.style.own")}</dd>
        </div>
        <div>
          <dt>{t("devices.firstSeen")}</dt>
          <dd>{new Date(editing.first_seen_at).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" })}</dd>
        </div>
      </dl>
      {editing.id === thisDevice?.id ? <p className="entity-preview__note">{t("devices.thisDevice")}</p> : null}
    </div>
  ) : null;

  return (
    <>
      <Card>
        <div className="stack">
          <div className="panel-head">
            <div>
              <div className="panel-title">{t("devices.title")}</div>
              <p className="muted">{t("devices.intro")}</p>
            </div>
          </div>
          {devices.length === 0 ? (
            devicesQuery.isPending ? (
              <SkeletonTable rows={3} columns={4} />
            ) : (
              <EmptyState items={t("devices.items")} description={t("devices.empty")} />
            )
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t("devices.name")}</th>
                    <th>{t("devices.kind")}</th>
                    <th>{t("devices.lastSeen")}</th>
                    <th>{t("devices.style")}</th>
                    <th className="action-row-cell" aria-label={t("devices.actions")} />
                  </tr>
                </thead>
                <tbody>
                  {devices.map((device) => {
                    const isThis = device.id === thisDevice?.id;
                    return (
                      <tr key={device.id} className="action-row clickable-row" onClick={() => modal.openEdit(entityKey(device))}>
                        <td>
                          <span className="device-name">
                            {device.name}
                            {isThis ? <Badge tone="info">{t("devices.thisDevice")}</Badge> : null}
                          </span>
                        </td>
                        <td>{[kindLabel(t, device), device.os].filter(Boolean).join(" · ")}</td>
                        <td>{lastSeen(device.last_seen_at)}</td>
                        <td data-table__keep="">{styleLabel(device)}</td>
                        <td className="action-row-cell">
                          <ActionMenu
                            name={device.name}
                            actions={[
                              { key: "edit", label: t("devices.edit"), onSelect: () => modal.openEdit(entityKey(device)) },
                              device.appearance
                                ? { key: "useAccount", label: t("devices.useAccountStyle"), onSelect: () => save.mutate({ device, patch: { style: "account" } }) }
                                : { key: "useOwn", label: t("devices.useOwnStyle"), onSelect: () => save.mutate({ device, patch: { style: "own" } }) },
                              ...(isThis
                                ? []
                                : [{ key: "copyStyle", label: t("devices.copyStyleHere"), onSelect: () => save.mutate({ device, patch: { style: "copy" } }) }]),
                              { key: "delete", label: t("devices.remove"), tone: "danger" as const, onSelect: () => confirmRemove(device) },
                            ]}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {save.error ? <p className="bungalow-help bungalow-help--error">{(save.error as Error).message}</p> : null}
        </div>
      </Card>

      {editing ? (
        <EntitySheet
          title={editing.name}
          subtitle={kindLabel(t, editing)}
          onClose={modal.close}
          closeLabel={t("sheet.close")}
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate(
              { device: editing, patch: { name, style } },
              { onSuccess: () => modal.close() },
            );
          }}
          footer={
            <FormActions
              onDelete={() => confirmRemove(editing)}
              deleteLabel={t("devices.remove")}
              deleting={remove.isPending}
              onCancel={modal.close}
              cancelLabel={t("form.cancel")}
              submitLabel={t("form.save")}
              saving={save.isPending}
              submitDisabled={!name.trim()}
            />
          }
          preview={preview}
        >
          <div className="stack">
            <Input label={t("devices.name")} required autoFocus value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
            <Select
              label={t("devices.style")}
              value={style}
              hint={t(style === "account" ? "devices.style.accountHint" : "devices.style.ownHint")}
              onChange={(e) => setStyle(e.target.value as StyleChoice)}
            >
              <option value="account">{t("devices.style.account")}</option>
              <option value="own">{t("devices.style.own")}</option>
              {editing.id === thisDevice?.id ? null : <option value="copy">{t("devices.style.copy")}</option>}
              {savedThemes.map((saved) => (
                <option key={saved.id} value={`saved:${saved.id}`}>
                  {t("devices.style.saved", { name: saved.name })}
                </option>
              ))}
            </Select>
            {save.error ? <p className="bungalow-help bungalow-help--error">{(save.error as Error).message}</p> : null}
            {remove.error ? <p className="bungalow-help bungalow-help--error">{(remove.error as Error).message}</p> : null}
          </div>
        </EntitySheet>
      ) : null}
    </>
  );
}
