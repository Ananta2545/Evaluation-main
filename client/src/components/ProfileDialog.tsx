import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "~/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "~/components/ui/dialog";
import { useAuth } from "~/context/AuthContext";
import { api, errorMessage, fileUrl } from "~/lib/api";
import type { User } from "~/types";

const personPic = "/assets/person.jpg";

export const ProfileDialog = ({ onClose }: { onClose: () => void }) => {
  const { user, setUser } = useAuth();
  const [name, setName] = useState(user?.name || "");
  const [about, setAbout] = useState(user?.about || "");
  const [avatar, setAvatar] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const onAvatarChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/") || file.type === "image/svg+xml") {
      toast.error("Avatar must be an image (PNG, JPG, GIF, WEBP)");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error("Avatar must be smaller than 5 MB");
      return;
    }
    setAvatar(file);
    setPreview(URL.createObjectURL(file));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return toast.error("Name is required");
    setSaving(true);
    try {
      const form = new FormData();
      form.append("name", name.trim());
      form.append("about", about.trim());
      if (avatar) form.append("avatar", avatar);
      const { data } = await api.patch("/users/me", form, { timeout: 60_000 });
      const updated = data.user as User;
      setUser(updated);
      if (preview) URL.revokeObjectURL(preview);
      toast.success("Profile updated");
      onClose();
    } catch (err) {
      toast.error(errorMessage(err, "Could not update profile"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="w-[calc(100%-2rem)] max-w-md">
        <DialogTitle>Edit profile</DialogTitle>
        <form onSubmit={submit} className="space-y-4">
          <div className="flex items-center gap-3">
            <img
              src={preview || (user?.avatarUrl ? fileUrl(user.avatarUrl) : personPic)}
              alt="Your avatar"
              className="h-16 w-16 rounded-full object-cover"
              onError={(e) => { e.currentTarget.src = personPic; }}
            />
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/jpg,image/gif,image/webp" className="hidden" onChange={onAvatarChange} />
            <Button type="button" variant="outline" onClick={() => fileRef.current?.click()}>Change avatar</Button>
          </div>
          <label className="block text-sm font-medium">
            Name
            <input
              value={name}
              maxLength={60}
              onChange={(e) => setName(e.target.value)}
              className="mt-1 w-full rounded-lg border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-purple-300"
            />
          </label>
          <label className="block text-sm font-medium">
            About
            <textarea
              value={about}
              maxLength={140}
              rows={3}
              onChange={(e) => setAbout(e.target.value)}
              className="mt-1 w-full resize-none rounded-lg border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-purple-300"
            />
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? "Saving…" : "Save"}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
};
