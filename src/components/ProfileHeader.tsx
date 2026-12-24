import { Avatar } from "@/src/components/Avatar";

interface Profile {
  displayName?: string;
  handle: string;
  description?: string;
  avatar?: string;
  followersCount?: number;
  followsCount?: number;
  postsCount?: number;
}

interface ProfileHeaderProps {
  profile: Profile;
}

const count = new Intl.NumberFormat();

export function ProfileHeader({ profile }: ProfileHeaderProps) {
  const name = profile.displayName || profile.handle;
  return (
    <div className="mb-8 flex items-start gap-[14px]">
      <Avatar src={profile.avatar} name={name} size={48} />
      <div className="min-w-0 flex-1 break-words">
        <h1 className="font-serif text-3xl font-normal tracking-tight">{name}</h1>
        <p className="font-mono text-xs text-[var(--ink-muted)]">{profile.handle}</p>
        {profile.description && <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed">{profile.description}</p>}
        <p className="mt-3 flex flex-wrap gap-x-4 text-xs tabular-nums text-[var(--ink-muted)]">
          <span>{count.format(profile.followersCount || 0)} followers</span>
          <span>{count.format(profile.followsCount || 0)} following</span>
          <span>{count.format(profile.postsCount || 0)} posts</span>
        </p>
      </div>
    </div>
  );
}
