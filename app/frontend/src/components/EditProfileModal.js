import { uploadImage } from "@/lib/uploadImage";
import { useState } from "react";
import axios from "axios";
import { API } from "@/App";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Camera } from "lucide-react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";

export default function EditProfileModal({ open, onClose, user, onUpdate }) {
  const { t } = useTranslation();
  const [location, setLocation] = useState(user.location || "");
  const [bio, setBio] = useState(user.bio || "");
  const [profilePic, setProfilePic] = useState(null);
  const [profilePicPreview, setProfilePicPreview] = useState(user.profile_pic);
  const [coverPic, setCoverPic] = useState(null);
  const [coverPicPreview, setCoverPicPreview] = useState(user.cover_pic);
  const [loading, setLoading] = useState(false);

  const handleProfilePicChange = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    setProfilePic(file);
    const reader = new FileReader();
    reader.onloadend = () => {
      setProfilePicPreview(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleCoverPicChange = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    setCoverPic(file);
    const reader = new FileReader();
    reader.onloadend = () => {
      setCoverPicPreview(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);

    try {
      const [avatar, cover] = await Promise.all([
        profilePic ? uploadImage(profilePic) : null,
        coverPic ? uploadImage(coverPic) : null,
      ]);
      const response = await axios.put(`${API}/auth/profile`, {
        bio, location, ...(avatar && { profile_pic: avatar }), ...(cover && { cover_pic: cover }),
      });

      onUpdate(response.data);
      toast.success(t("editprofile.success"));
    } catch (error) {
      toast.error(t("editprofile.err"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="z-[70] max-h-[min(90dvh,calc(100dvh-var(--nexus-safe-top)-var(--nexus-safe-bottom)))] max-w-lg overflow-y-auto border-zinc-800 bg-black text-white">
        <DialogHeader>
          <DialogTitle className="text-xl">{t("editprofile.title")}</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Couverture et avatar du profil */}
          <div className="relative -mx-6 -mt-2">
            <div className="relative h-32 overflow-hidden bg-slate-800 sm:h-36"
              style={{ background: coverPicPreview ? undefined : "linear-gradient(135deg,#0d1e3d,#0b1326)" }}>
              {coverPicPreview && (
                <img src={coverPicPreview} alt={t("editprofile.cover_alt")} className="w-full h-full object-cover" />
              )}
              <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black via-black/30 to-transparent" />
              <Label
                htmlFor="cover-pic-upload"
                className="absolute right-2 top-2 flex cursor-pointer items-center gap-2 rounded-full bg-black/70 px-3 py-2 text-xs text-white hover:bg-black"
              >
                <Camera className="h-4 w-4" aria-hidden="true" /> Changer la bannière
              </Label>
              <Input
                id="cover-pic-upload"
                data-testid="cover-pic-input"
                type="file"
                accept="image/*"
                onChange={handleCoverPicChange}
                className="sr-only"
              />
            </div>
            {/* Avatar chevauchant la bannière */}
            <div className="absolute left-6 -bottom-10">
              <div className="relative">
                <Avatar className="w-24 h-24 border-4 border-slate-900">
                  <AvatarImage src={profilePicPreview} />
                  <AvatarFallback className="bg-slate-700 text-2xl">
                    {user.username[0].toUpperCase()}
                  </AvatarFallback>
                </Avatar>
                <Label
                  htmlFor="profile-pic-upload"
                  className="absolute bottom-0 right-0 bg-cyan-500 hover:bg-cyan-600 rounded-full p-2 cursor-pointer"
                >
                  <Camera className="w-4 h-4 text-white" />
                </Label>
                <Input
                  id="profile-pic-upload"
                  data-testid="profile-pic-input"
                  type="file"
                  accept="image/*"
                  onChange={handleProfilePicChange}
                  className="hidden"
                />
              </div>
            </div>
          </div>
          {/* Espace réservé sous l'avatar chevauchant */}
          <div className="h-12" aria-hidden />

          <div>
            <Label htmlFor="bio">{t("editprofile.bio")}</Label>
            <Textarea
              id="bio"
              data-testid="edit-bio-input"
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder={t("editprofile.bio_placeholder")}
              className="bg-slate-800 border-slate-700 text-white"
              rows={4}
            />
            <Label htmlFor="profile-location" className="block pt-2">Localisation</Label>
            <Input id="profile-location" value={location} onChange={(event) => setLocation(event.target.value)} maxLength={120} className="border-zinc-800 bg-black" />
          </div>

          <div className="flex gap-2 justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              className="border-slate-700"
              data-testid="cancel-edit-button"
            >
              {t("editprofile.cancel")}
            </Button>
            <Button
              type="submit"
              disabled={loading}
              className="bg-gradient-to-r from-cyan-500 to-blue-500 hover:from-cyan-600 hover:to-blue-600"
              data-testid="save-profile-button"
            >
              {loading ? t("editprofile.saving") : t("editprofile.save")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
