import { useMemo, useState, type FormEvent } from "react";
import { Button, Checkbox, Icon, Input, Select } from "../design-system/bungalow-79d923";
import { EntitySheet } from "../entities/EntitySheet";
import { EntityPicker } from "../entities/EntityPicker";
import { FormActions } from "../entities/FormActions";
import { getLocalizedText } from "../apps/types";
import type { EntityType } from "../register";
import { useI18n } from "../i18n/i18n";
import { componentName, useViewComponents, withDefaultProps, type ViewComponent, type ViewComponentProp } from "./components";

/** The views on screen that can take a new element. */
export interface AddTarget {
  id: string;
  title: string;
}

/**
 * "Add element": every component users can place (apps that are on and offered by the site), for
 * the view picked when the page has several. Picking one adds it at the end of that view and, when
 * it has settings, opens them.
 */
export function AddElementSheet({
  targets,
  onAdd,
  onClose,
}: {
  targets: AddTarget[];
  onAdd: (viewId: string, component: ViewComponent) => void;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const [viewId, setViewId] = useState(targets[0]?.id ?? "");
  const [query, setQuery] = useState("");
  const components = useViewComponents(viewId || undefined);
  const needle = query.trim().toLowerCase();
  const shown = useMemo(
    () =>
      components.filter((component) => {
        if (!needle) return true;
        const text = [componentName(component, locale), component.description ? getLocalizedText(component.description, locale) : ""].join(" ").toLowerCase();
        return text.includes(needle);
      }),
    [components, needle, locale],
  );
  return (
    <EntitySheet title={t("customize.add")} onClose={onClose} closeLabel={t("customize.close")} draft={false}>
      <div className="stack">
        {targets.length > 1 ? (
          <Select label={t("customize.addTo")} value={viewId} onChange={(event) => setViewId(event.target.value)}>
            {targets.map((target) => (
              <option key={target.id} value={target.id}>
                {target.title}
              </option>
            ))}
          </Select>
        ) : null}
        <Input type="search" label={t("customize.searchComponents")} value={query} onChange={(event) => setQuery(event.target.value)} autoFocus />
        {shown.length ? (
          <ul className="customize-components" data-row-list="off">
            {shown.map((component) => (
              <li key={component.id}>
                <button type="button" className="customize-components__item" onClick={() => onAdd(viewId, component)}>
                  <span className="customize-components__icon">
                    <Icon name={(component.iconName ?? "grid") as never} />
                  </span>
                  <span className="customize-components__text">
                    <strong>{componentName(component, locale)}</strong>
                    {component.description ? <span className="muted">{getLocalizedText(component.description, locale)}</span> : null}
                  </span>
                  <Icon name="plus" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">{t("customize.noComponents")}</p>
        )}
      </div>
    </EntitySheet>
  );
}

/** An element's heading and its component's settings, as the manifest's `props` describe them. */
export function ElementSettingsSheet({
  component,
  title,
  props,
  onSave,
  onRemove,
  onClose,
}: {
  component: ViewComponent;
  title?: string;
  props?: Record<string, unknown>;
  onSave: (change: { title: string | null; props: Record<string, unknown> }) => void;
  /** Only for elements the user added; the view's own can only be hidden. */
  onRemove?: () => void;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const [heading, setHeading] = useState(title ?? "");
  const [values, setValues] = useState<Record<string, unknown>>(() => withDefaultProps(component, props));
  const set = (key: string, value: unknown) => setValues((current) => ({ ...current, [key]: value }));
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSave({ title: heading.trim() || null, props: values });
  };
  return (
    <EntitySheet
      title={t("customize.settingsOf", { name: componentName(component, locale) })}
      onClose={onClose}
      closeLabel={t("customize.close")}
      draft={false}
      onSubmit={submit}
      footer={
        <FormActions
          onCancel={onClose}
          cancelLabel={t("customize.cancel")}
          onDelete={onRemove}
          deleteLabel={t("customize.remove")}
          submitLabel={t("customize.save")}
          alwaysSubmittable
        />
      }
    >
      <div className="form-grid">
        <Input label={t("customize.heading")} placeholder={componentName(component, locale)} maxLength={200} value={heading} onChange={(event) => setHeading(event.target.value)} />
        {component.props.map((prop) => (
          <PropField key={prop.key} prop={prop} value={values[prop.key]} onChange={(value) => set(prop.key, value)} locale={locale} />
        ))}
      </div>
    </EntitySheet>
  );
}

function PropField({ prop, value, onChange, locale }: { prop: ViewComponentProp; value: unknown; onChange: (value: unknown) => void; locale: string }) {
  const label = getLocalizedText(prop.label, locale);
  const hint = prop.description ? getLocalizedText(prop.description, locale) : undefined;
  switch (prop.type) {
    case "checkbox":
      return <Checkbox label={label} checked={value === true} onChange={(event) => onChange(event.target.checked)} />;
    case "number":
      return (
        <Input
          type="number"
          label={label}
          hint={hint}
          required={prop.required}
          min={prop.min}
          max={prop.max}
          value={typeof value === "number" ? String(value) : ""}
          onChange={(event) => onChange(event.target.value === "" ? null : Number(event.target.value))}
        />
      );
    case "select":
      return (
        <Select label={label} required={prop.required} value={typeof value === "string" ? value : ""} onChange={(event) => onChange(event.target.value || null)}>
          {prop.required ? null : <option value="">—</option>}
          {(prop.options ?? []).map((option) => (
            <option key={option.value} value={option.value}>
              {getLocalizedText(option.label, locale)}
            </option>
          ))}
        </Select>
      );
    case "entity":
      return prop.multiple ? (
        <EntityPicker
          multiple
          label={label}
          hint={hint}
          valueKind="uri"
          types={prop.entityTypes as EntityType[] | undefined}
          value={Array.isArray(value) ? (value as string[]) : []}
          onChange={(next) => onChange(next)}
        />
      ) : (
        <EntityPicker
          label={label}
          hint={hint}
          required={prop.required}
          valueKind="uri"
          types={prop.entityTypes as EntityType[] | undefined}
          value={typeof value === "string" ? value : null}
          onChange={(next) => onChange(next)}
        />
      );
    case "longText":
      return (
        <div className="bungalow-field">
          <label className="bungalow-label">
            {label}
            <textarea
              className="bungalow-input customize-textarea"
              rows={6}
              required={prop.required}
              maxLength={prop.max ?? 20000}
              value={typeof value === "string" ? value : ""}
              onChange={(event) => onChange(event.target.value)}
            />
          </label>
          {hint ? <span className="bungalow-help">{hint}</span> : null}
        </div>
      );
    default:
      return <Input label={label} hint={hint} required={prop.required} maxLength={prop.max ?? 2000} value={typeof value === "string" ? value : ""} onChange={(event) => onChange(event.target.value)} />;
  }
}

/** A button that opens an element's settings, for the element's bar. */
export function ElementSettingsButton({ name, onClick }: { name: string; onClick: () => void }) {
  const { t } = useI18n();
  return (
    <Button size="sm" variant="ghost" className="customize-element__settings" aria-label={t("customize.settingsOf", { name })} title={t("customize.settingsOf", { name })} onClick={onClick}>
      <Icon name="settings" />
    </Button>
  );
}
