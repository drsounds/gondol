import { useState } from "react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { Button, Card, Input } from "../../../../../../design-system/bungalow-79d923";
import { EntityDescription } from "../../../../../../entities/ClampedText";
import { EntityArtTile } from "../../../../../../entities/EntityArt";
import { EntityHeader, EntityHeaderType, EntityToolbar } from "../../../../../../entities/EntityHeader";
import { EntityRow } from "../../../../../../entities/EntityRow";
import { EntitySheet } from "../../../../../../entities/EntitySheet";
import { FormActions } from "../../../../../../entities/FormActions";
import { entityKey } from "../../../../../../entities/slugs";
import { toEntityUri } from "../../../../../../entities/uri";
import { useI18n } from "../../../../../../i18n/i18n";
import { mediaHost } from "../../../../../../media/host";
import { MediaPickerDialog } from "../../../../../../media/MediaPickerDialog";
import { useEntityModal } from "../../../../../../navigation/useEntityModal";
import type { DateRangeSearch } from "../../../../../../navigation/dateRangeSearch";
import { EmptyState } from "../../../../../../shell/EmptyState";
import { SkeletonHeader, SkeletonRows } from "../../../../../../shell/Skeleton";
import { useSiteShows } from "../../../../../../sites/sites";
import {
  isValidUsername,
  profileUri,
  suggestUsername,
  useDeleteProfile,
  useFollow,
  useOwnProfile,
  useProfileDirectory,
  useProfilePage,
  useProfilePeople,
  useProfilePlaylists,
  useSaveProfile,
  type ProfileImage,
  type ProfileInput,
  type ProfilePage,
  type ProfilePerson,
} from "../../../../models/profiles";
import type { ProfileRow } from "../../../../models/types";

function useGo() {
  const navigate = useNavigate();
  return (to: string) => navigate({ to, search: (prev: DateRangeSearch) => prev } as Parameters<typeof navigate>[0]);
}

/**
 * Profiles: `/profiles` is the directory of public profiles (and the way to make your own),
 * `/profiles/<username>` a profile with its followers, following and playlists,
 * `/profiles/<username>/followers` and `/following` their lists, and `/profiles/new` and
 * `/profiles/<username>/edit` the sheet. Publicly they are `/user/<username>`.
 */
export function ProfilesPanel() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const match = /^\/profiles\/([^/]+)(?:\/(followers|following|edit))?\/?$/.exec(pathname);
  const key = match && match[1] !== "new" ? match[1] : null;
  if (!key) return <ProfileDirectory />;
  const section = match?.[2] === "followers" || match?.[2] === "following" ? match[2] : null;
  return <ProfileView profileKey={key} section={section} />;
}

function Avatar({ image, name, size }: { image: ProfileImage | null; name: string; size: "sm" | "md" | "lg" }) {
  return <EntityArtTile type={"user" as never} title={name} size={size} cover={image?.src} />;
}

function ProfileDirectory() {
  const { t } = useI18n();
  const go = useGo();
  const siteShows = useSiteShows();
  const modal = useEntityModal("/profiles");
  const own = useOwnProfile();
  const directory = useProfileDirectory();
  const profiles = (directory.data ?? []).filter((p) => siteShows.uri(profileUri(p.id)));
  const mine = own.data ?? null;

  return (
    <>
      <Card>
        <div className="stack">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">{t("profiles.title")}</h2>
              <p className="muted">{t("profiles.intro")}</p>
            </div>
            <div className="row-actions">
              {mine ? (
                <Button size="sm" tone="primary" onClick={() => go(`/profiles/${entityKey(mine)}`)}>
                  {t("profiles.myProfile")}
                </Button>
              ) : (
                <Button size="sm" tone="primary" onClick={modal.openNew}>
                  {t("profiles.create")}
                </Button>
              )}
            </div>
          </div>
          {directory.isPending ? (
            <SkeletonRows rows={5} />
          ) : profiles.length === 0 ? (
            <EmptyState items={t("profiles.items")} actionLabel={t("profiles.create")} onAction={mine ? undefined : modal.openNew} />
          ) : (
            <ul className="library-list">
              {profiles.map((p) => (
                <EntityRow
                  key={p.id}
                  name={p.display_name}
                  meta={`@${p.username}${p.is_public ? "" : ` · ${t("visibility.private")}`}`}
                  uri={profileUri(p.id)}
                  onOpen={() => go(`/profiles/${entityKey(p)}`)}
                />
              ))}
            </ul>
          )}
        </div>
      </Card>
      {modal.mode === "new" ? <ProfileSheet profile={null} onClose={modal.close} /> : null}
    </>
  );
}

function ProfileView({ profileKey, section }: { profileKey: string; section: "followers" | "following" | null }) {
  const { t } = useI18n();
  const go = useGo();
  const modal = useEntityModal("/profiles");
  const page = useProfilePage(profileKey);
  const own = useOwnProfile();
  const profile = page.data ?? null;
  const editing = modal.mode === "edit" && own.data && profile?.own ? own.data : null;

  if (page.isPending) return <Card><SkeletonHeader rows={4} round /></Card>;
  if (!profile) {
    return (
      <Card>
        <p className="stat-label">{t("profiles.notFound")}</p>
      </Card>
    );
  }

  return (
    <>
      <Card className="profile-page hero-page">
        <div className="stack">
          <ProfileHeader profile={profile} onBack={() => go("/profiles")} onSection={(s) => go(`/profiles/${profileKey}/${s}`)} />
          <ProfileToolbar profile={profile} onEdit={() => go(`/profiles/${entityKey(profile)}/edit`)} />
          {section ? (
            <PeopleList profile={profile} kind={section} onBack={() => go(`/profiles/${profileKey}`)} />
          ) : (
            <>
              {profile.bio?.trim() ? <EntityDescription>{profile.bio.trim()}</EntityDescription> : null}
              <ProfilePlaylistsSection profile={profile} />
            </>
          )}
        </div>
      </Card>
      {editing ? <ProfileSheet profile={editing} onClose={modal.close} /> : null}
    </>
  );
}

function ProfileHeader({ profile, onBack, onSection }: { profile: ProfilePage; onBack: () => void; onSection: (s: "followers" | "following") => void }) {
  const { t } = useI18n();
  const uri = profileUri(profile.id);
  return (
    <EntityHeader
      uri={uri}
      image={profile.header?.src}
      tintImage={profile.avatar?.src}
      description={profile.bio?.trim() ? <EntityDescription>{profile.bio.trim()}</EntityDescription> : null}
      back={
        <button type="button" className="link-button entity-view__back" onClick={onBack}>
          ‹ {t("profiles.title")}
        </button>
      }
      art={<Avatar image={profile.avatar} name={profile.display_name} size="lg" />}
    >
      <EntityHeaderType badge={profile.is_public ? undefined : t("visibility.private")}>{t("entity.user")}</EntityHeaderType>
      <h1 className="entity-view__title">{profile.display_name}</h1>
      <span className="entity-view__meta">
        @{profile.username}
        {profile.followers !== null ? (
          <>
            {" · "}
            <button type="button" className="link-button" onClick={() => onSection("followers")}>
              {t("profiles.followerCount", { count: profile.followers })}
            </button>
          </>
        ) : null}
        {profile.following !== null ? (
          <>
            {" · "}
            <button type="button" className="link-button" onClick={() => onSection("following")}>
              {t("profiles.followingCount", { count: profile.following })}
            </button>
          </>
        ) : null}
      </span>
    </EntityHeader>
  );
}

function ProfileToolbar({ profile, onEdit }: { profile: ProfilePage; onEdit: () => void }) {
  const { t } = useI18n();
  const follow = useFollow(profile);
  return (
    <EntityToolbar
      uri={profileUri(profile.id)}
      name={profile.display_name}
      actions={profile.own ? [{ key: "edit", label: t("actions.edit"), onSelect: onEdit }] : []}
      extra={
        profile.own ? undefined : (
          <Button size="sm" variant={follow.following ? "outline" : undefined} tone={follow.following ? undefined : "primary"} onClick={() => void follow.set(!follow.following)}>
            {follow.following ? t("profiles.following") : t("profiles.follow")}
          </Button>
        )
      }
    />
  );
}

function PeopleList({ profile, kind, onBack }: { profile: ProfilePage; kind: "followers" | "following"; onBack: () => void }) {
  const { t } = useI18n();
  const go = useGo();
  const people = useProfilePeople(profile.id, kind);
  const hidden = kind === "followers" ? profile.followers === null : profile.following === null;
  return (
    <section className="stack">
      <h2>
        <button type="button" className="link-button" onClick={onBack}>
          ‹ {profile.display_name}
        </button>
        {" · "}
        {kind === "followers" ? t("profiles.followers") : t("profiles.followingTitle")}
      </h2>
      {hidden ? (
        <p className="stat-label">{t("profiles.listPrivate")}</p>
      ) : people.isPending ? (
        <SkeletonRows rows={4} />
      ) : (people.data ?? []).length === 0 ? (
        <p className="stat-label">{kind === "followers" ? t("profiles.noFollowers") : t("profiles.noFollowing")}</p>
      ) : (
        <ul className="library-list">
          {(people.data ?? []).map((p: ProfilePerson) => (
            <EntityRow
              key={p.id}
              name={p.display_name}
              meta={`@${p.username}`}
              uri={profileUri(p.id)}
              art={<Avatar image={p.avatar} name={p.display_name} size="sm" />}
              onOpen={() => go(`/profiles/${entityKey(p)}`)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function ProfilePlaylistsSection({ profile }: { profile: ProfilePage }) {
  const { t } = useI18n();
  const go = useGo();
  const siteShows = useSiteShows();
  const shown = profile.own || profile.show_playlists;
  const playlists = useProfilePlaylists(profile.id, shown);
  if (!shown) return <p className="stat-label">{t("profiles.playlistsPrivate")}</p>;
  const rows = (playlists.data ?? []).filter((p) => siteShows.uri(toEntityUri("playlist", p.id)));
  return (
    <section className="stack">
      <h2>{t("entityPlural.playlist")}</h2>
      {playlists.isPending ? (
        <SkeletonRows rows={3} />
      ) : rows.length === 0 ? (
        <p className="stat-label">{t("profiles.noPlaylists")}</p>
      ) : (
        <ul className="library-list">
          {rows.map((p) => (
            <EntityRow
              key={p.id}
              name={p.name}
              meta={[t("entity.playlist"), p.is_public ? null : t("visibility.private")].filter(Boolean).join(" · ")}
              uri={toEntityUri("playlist", p.id)}
              onOpen={() => go(`/playlists/${p.slug}`)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : typeof error === "object" && error && "message" in error ? String((error as { message: unknown }).message) : String(error);
  return /duplicate key|profiles_username|profiles_slug/i.test(message) ? "" : message;
}

/** Create or edit the user's profile: username, name, bio, images and what is public. */
function ProfileSheet({ profile, onClose }: { profile: ProfileRow | null; onClose: () => void }) {
  const { t } = useI18n();
  const go = useGo();
  const media = mediaHost();
  const { CoverFrame } = media;
  const images = media.useImages().data ?? [];
  const page = useProfilePage(profile?.id ?? "");
  const save = useSaveProfile();
  const remove = useDeleteProfile();
  const [edited, setEdited] = useState<Partial<ProfileInput>>({});
  const [usernameTouched, setUsernameTouched] = useState(!!profile);
  const draft: ProfileInput = {
    username: profile?.username ?? "",
    display_name: profile?.display_name ?? "",
    bio: profile?.bio ?? "",
    avatar_media_id: profile?.avatar_media_id ?? null,
    header_media_id: profile?.header_media_id ?? null,
    is_public: profile?.is_public ?? true,
    show_followers: profile?.show_followers ?? true,
    show_following: profile?.show_following ?? true,
    show_playlists: profile?.show_playlists ?? true,
    ...edited,
  };
  const set = <K extends keyof ProfileInput>(key: K, value: ProfileInput[K]) => setEdited((e) => ({ ...e, [key]: value }));
  const srcFor = (id: string | null, saved: ProfileImage | null | undefined) => (id ? (images.find((m) => m.id === id)?.src ?? (saved?.id === id ? saved.src : null)) : null);
  const avatarSrc = srcFor(draft.avatar_media_id, page.data?.avatar);
  const headerSrc = srcFor(draft.header_media_id, page.data?.header);
  const usernameOk = isValidUsername(draft.username);
  const taken = save.error ? errorText(save.error) === "" : false;

  const slots = [
    { key: "avatar_media_id" as const, label: t("profiles.avatar"), slot: "square_cover_image" as const, src: avatarSrc },
    { key: "header_media_id" as const, label: t("profiles.headerImage"), slot: "header_image" as const, src: headerSrc },
  ];
  const toggles = [
    { key: "show_followers" as const, label: t("profiles.showFollowers") },
    { key: "show_following" as const, label: t("profiles.showFollowing") },
    { key: "show_playlists" as const, label: t("profiles.showPlaylists") },
  ];

  return (
    <EntitySheet
      title={profile ? profile.display_name : t("profiles.create")}
      uri={profile ? profileUri(profile.id) : undefined}
      onClose={onClose}
      closeLabel={t("sheet.close")}
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate(
          { input: draft, existing: profile },
          { onSuccess: (id) => { onClose(); go(`/profiles/${draft.username.trim().toLowerCase() || id}`); } },
        );
      }}
      footer={
        <FormActions
          onDelete={profile ? () => remove.mutate(profile.id, { onSuccess: () => { onClose(); go("/profiles"); } }) : undefined}
          deleteLabel={t("profiles.delete")}
          deleting={remove.isPending}
          onCancel={profile ? undefined : onClose}
          cancelLabel={t("form.cancel")}
          submitLabel={profile ? t("form.save") : t("profiles.create")}
          saving={save.isPending}
          submitDisabled={!usernameOk || !draft.display_name.trim()}
        />
      }
      preview={
        <div className="entity-preview">
          <div className="stack">
            {headerSrc ? <img src={headerSrc} alt="" style={{ width: "100%", maxHeight: "8rem", objectFit: "cover", borderRadius: "0.5rem" }} /> : null}
            <Avatar image={avatarSrc ? { id: "", name: "", src: avatarSrc } : null} name={draft.display_name || "?"} size="lg" />
            <h2>{draft.display_name || t("profiles.namePlaceholder")}</h2>
            <p className="muted">@{draft.username || "username"}</p>
          </div>
          {draft.bio.trim() ? <EntityDescription>{draft.bio.trim()}</EntityDescription> : null}
          <dl className="entity-preview__meta">
            <div>
              <dt>{t("visibility.label")}</dt>
              <dd>{draft.is_public ? t("visibility.public") : t("visibility.private")}</dd>
            </div>
          </dl>
        </div>
      }
    >
      <div className="stack">
        <div className="form-grid">
          <Input
            label={t("profiles.displayName")}
            required
            value={draft.display_name}
            placeholder={t("profiles.namePlaceholder")}
            onChange={(e) => {
              set("display_name", e.target.value);
              if (!usernameTouched) set("username", suggestUsername(e.target.value));
            }}
          />
          <Input
            label={t("profiles.username")}
            required
            value={draft.username}
            onChange={(e) => {
              setUsernameTouched(true);
              set("username", e.target.value.toLowerCase());
            }}
            hint={draft.username && !usernameOk ? t("profiles.usernameInvalid") : t("profiles.usernameHint")}
          />
        </div>
        <div className="bungalow-field">
          <label className="bungalow-label" htmlFor="profile-bio">
            {t("profiles.bio")}
          </label>
          <textarea id="profile-bio" className="bungalow-input form-textarea" rows={4} value={draft.bio} onChange={(e) => set("bio", e.target.value)} />
        </div>
        {media.ImagePicker
          ? slots.map(({ key, label, slot, src }) => {
              const id = draft[key];
              return (
                <div key={key} className="cover-slot">
                  <div className="cover-slot__head">
                    {CoverFrame ? <CoverFrame slot={slot} src={src} label={label} small /> : null}
                    <div className="cover-slot__text">
                      <span className="choice-list__label">{label}</span>
                      <span className="choice-list__hint">{id ? (images.find((m) => m.id === id)?.name ?? "") : t("covers.none")}</span>
                    </div>
                    <div className="cover-slot__actions">
                      {id ? (
                        <Button type="button" variant="ghost" size="sm" onClick={() => set(key, null)}>
                          {t("covers.clear")}
                        </Button>
                      ) : null}
                    </div>
                  </div>
                  <MediaPickerDialog imageOnly canClear={false} label={label} value={id} onChange={(mediaId) => set(key, mediaId)} />
                </div>
              );
            })
          : null}
        <label className="bungalow-check">
          <input type="checkbox" checked={draft.is_public} onChange={(e) => set("is_public", e.target.checked)} />
          <span>{t("profiles.makePublic")}</span>
        </label>
        <p className="stat-label">{t("profiles.visibilityHint")}</p>
        {toggles.map(({ key, label }) => (
          <label key={key} className="bungalow-check">
            <input type="checkbox" checked={draft[key]} onChange={(e) => set(key, e.target.checked)} />
            <span>{label}</span>
          </label>
        ))}
        {taken ? <p className="bungalow-help bungalow-help--error">{t("profiles.usernameTaken")}</p> : null}
        {save.error && !taken ? <p className="bungalow-help bungalow-help--error">{errorText(save.error)}</p> : null}
      </div>
    </EntitySheet>
  );
}

