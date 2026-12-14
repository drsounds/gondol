import { useMemo } from "react";
import { Icon, type IconName } from "../design-system/bungalow-79d923";
import type { DynamicMenuSection } from "../apps/types";
import { Widgets } from "../apps/navigation";
import { CustomizableView } from "../customize/CustomizableView";
import { useCustomize } from "../customize/CustomizeContext";
import { useNarrowScreen } from "../customize/CustomizableChildren";
import { applyLayoutOrder, useViewLayoutsWithPrefix } from "../customize/viewLayouts";
import { useI18n } from "../i18n/i18n";
import type { MenuStyle } from "../theme/userTheme";
import { AppPages, AppRows, isPathActive } from "./AppMenu";
import { NavItem } from "./NavItem";

/**
 * The menu is customizable like a page (customize/): the apps' order and which are shown (view
 * `menu`, an element per app section) and each app's pages (view `menu:<section id>`). The order
 * applies wherever the menu is drawn (sidebar, apps menu, phone drawer); in customize mode the
 * sidebar shows every section and page in their default order, to drag, hide and show.
 */

const sectionId = (section: DynamicMenuSection) => section.id;
const itemId = (item: DynamicMenuSection["items"][number]) => item.id;

/** The sections in the user's order, without hidden apps and pages. */
export function useCustomizedMenu(sections: DynamicMenuSection[]): DynamicMenuSection[] {
  const layouts = useViewLayoutsWithPrefix("menu");
  return useMemo(() => {
    if (!layouts.size) return sections;
    return applyLayoutOrder(sections, sectionId, layouts.get("menu")).map((section) => {
      const layout = layouts.get(`menu:${section.id}`);
      return layout ? { ...section, items: applyLayoutOrder(section.items, itemId, layout) } : section;
    });
  }, [sections, layouts]);
}

/** The sidebar's app sections: as the user ordered them, or editable while customizing. */
export function MenuSections({
  sections,
  allSections,
  menuStyle,
  pathname,
  onNavigate,
  collapsed,
  openId,
  onOpen,
}: {
  /** In the user's order (useCustomizedMenu). */
  sections: DynamicMenuSection[];
  /** Every section in its default order, for customize mode. */
  allSections: DynamicMenuSection[];
  menuStyle: MenuStyle;
  pathname: string;
  onNavigate: (path: string) => void;
  collapsed?: boolean;
  openId: string | null;
  onOpen: (id: string | null) => void;
}) {
  const { t } = useI18n();
  // Phones show the apps in the menu drawer, not here, so there's nothing to customize in place.
  const phone = useNarrowScreen();
  const editing = !!useCustomize()?.editing && !phone;
  if (editing) {
    return (
      <CustomizableView
        view="menu"
        title={t("nav.label")}
        entry={false}
        className="customizable-menu"
        elements={allSections
          .filter((section) => menuStyle === "features" || section.items.length > 0)
          .map((section) => ({
            id: section.id,
            title: section.title,
            node:
              menuStyle === "features" ? (
                <div className="nav-group bottom-nav__group">
                  <CustomizableView
                    view={`menu:${section.id}`}
                    title={section.title}
                    entry={false}
                    compact
                    elements={section.items.map((item) => ({
                      id: item.id,
                      title: item.name,
                      node: (
                        <NavItem
                          icon={<Icon name={item.iconName} />}
                          label={item.name}
                          extra
                          active={isPathActive(pathname, item.path)}
                          onClick={() => onNavigate(item.path)}
                        />
                      ),
                    }))}
                  />
                  {section.widgets?.length ? <Widgets widgets={section.widgets} props={{ pathname, onNavigate, extra: true, collapsed }} /> : null}
                </div>
              ) : (
                <NavItem
                  icon={<Icon name={(section.iconName ?? section.items[0]?.iconName ?? "three-dots-h") as IconName} />}
                  label={section.title}
                  extra
                  active={false}
                  onClick={() => {}}
                />
              ),
          }))}
      />
    );
  }
  if (menuStyle === "features") {
    return (
      <>
        {sections.map((section) => (
          <div key={section.id} className="nav-group bottom-nav__group">
            <div className="nav-group__label">{section.title}</div>
            <AppPages section={section} pathname={pathname} onNavigate={onNavigate} extra collapsed={collapsed} />
          </div>
        ))}
      </>
    );
  }
  return <AppRows sections={sections.filter((section) => section.items.length > 0)} pathname={pathname} openId={openId} onOpen={onOpen} onNavigate={onNavigate} extra />;
}
