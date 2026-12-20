import axios from "axios";
import { API } from "@/App";

export async function uploadImage(file) {
  return uploadMedia(file, "image");
}

export async function uploadMedia(file, type, onProgress) {
  const { data: signature } = await axios.post(API + "/media/sign");
  const form = new FormData();
  form.append("file", file);
  for (const key of ["api_key", "timestamp", "folder", "signature"]) form.append(key, signature[key]);
  // Use native fetch so the Nexus bearer token stays on the Nexus API.
  const url = "https://api.cloudinary.com/v1_1/" + encodeURIComponent(signature.cloud_name) + "/" + type + "/upload";
  if (onProgress) return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", url);
    request.responseType = "json";
    request.timeout = 300000;
    request.upload.onprogress = event => {
      if (event.lengthComputable) onProgress(Math.round(event.loaded * 100 / event.total));
    };
    const fail = () => reject(new Error("Impossible d’envoyer la vidéo."));
    request.onerror = request.ontimeout = request.onabort = fail;
    request.onload = () => {
      if (request.status < 200 || request.status >= 300 || request.response?.resource_type !== type || !request.response.secure_url) return fail();
      resolve(request.response.secure_url);
    };
    request.send(form);
  });
  const response = await fetch(url, { method: "POST", body: form });
  if (!response.ok) throw new Error("Impossible d’envoyer le média.");
  const result = await response.json();
  if (!result.secure_url) throw new Error("URL de le média manquante.");
  return result.secure_url;
}
