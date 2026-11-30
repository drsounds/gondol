import { Card } from "../../../../../../design-system/bungalow-79d923";
import { useI18n } from "../../../../../../i18n/i18n";
import { DeveloperModeToggle } from "../../../../../../shell/DeveloperModeToggle";

export function DeveloperPage() {
  const { t } = useI18n();
  return (
    <Card>
      <div className="stack">
        <h1 className="panel-title">{t("developer.title")}</h1>
        <p className="muted">{t("developer.intro")}</p>
        <DeveloperModeToggle />
      </div>
    </Card>
  );
}
