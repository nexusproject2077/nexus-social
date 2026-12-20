const origin = "https://nexus-social.merickoken54.workers.dev";
const api = "https://nexus-social-api-ts.merickoken54.workers.dev";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const response = await env.ASSETS.fetch(request);
    if (!response.headers.get("content-type")?.includes("text/html")) return response;
    const match = url.pathname.match(/^\/(post|profile|profil|clips|nexus-clips)\/([^/]+)\/?$/);
    const canonical = origin + url.pathname.replace(/\/$/, "") + (url.pathname === "/" ? "/" : "");
    let title, description, image, graph;
    let indexable = url.pathname === "/" || ["/a-propos", "/comment-ca-marche", "/guides", "/faq", "/mentions-legales", "/confidentialite", "/cgu", "/cookies"].includes(url.pathname);
    if (match) {
      const isClip = match[1] === "clips" || match[1] === "nexus-clips";
      const isPost = isClip || match[1] === "post";
      try {
        const upstream = await fetch(api + "/api/" + (isClip ? "clips/" : isPost ? "posts/" : "users/") + match[2], {
          signal: AbortSignal.timeout(2500),
        });
        if (upstream.ok) {
          const item = await upstream.json();
          const name = isPost ? item.author_username : item.username;
          if (typeof name === "string" && name) {
            indexable = true;
            title = isPost ? "Publication de @" + name + " · Nexus Social" : "@" + name + " · Nexus Social";
            description = String((isPost ? item.content : item.bio) || title).replace(/\s+/g," ").trim().slice(0, 160);
            const candidate = isPost && item.media_type === "image" ? item.media_url : !isPost ? item.cover_pic || item.profile_pic : null;
            if (typeof candidate === "string" && candidate.startsWith("https://res.cloudinary.com/")) image = candidate;
            graph = isPost ? { "@type": "SocialMediaPosting", headline: title, description, url: canonical, author: { "@type": "Person", name }, ...(Number.isFinite(Date.parse(item.created_at)) ? {datePublished: item.created_at} : {}) } : { "@type": "ProfilePage", url: canonical, mainEntity: { "@type": "Person", name, alternateName: "@" + name } };
          }
        }
      } catch { /* Keep generic metadata when the API is unavailable. */ }
    }
    const rewrite = new HTMLRewriter()
      .on('link[rel="canonical"]', { element: (el) => el.setAttribute("href", canonical) })
      .on('meta[property="og:url"]', { element: (el) => el.setAttribute("content", canonical) })
      .on("head", { element: (el) => {
        if (!indexable) el.append('<meta name="robots" content="noindex,follow">', {html:true});
        if (graph) {
          const payload = JSON.stringify({"@context":"https://schema.org","@graph":[graph,{"@type":"BreadcrumbList",itemListElement:[{"@type":"ListItem",position:1,name:"Nexus Social",item:origin+"/"},{"@type":"ListItem",position:2,name:title,item:canonical}]}]}).replace(/</g,"\\u003c");
          el.append('<script type="application/ld+json">' + payload + '</script>', {html:true});
        }
      }});
    if (url.pathname === "/") rewrite.on("#root", { element: (el) => el.setInnerContent("<main class=\"mx-auto max-w-3xl space-y-8 px-6 pb-12 pt-safe-4 text-white\">\n    <h1 class=\"text-4xl font-black\">Nexus Social</h1>\n    <p>Suivez l’actualité, découvrez les sorties locales près de chez vous et échangez avec vos amis.</p>\n    <div class=\"flex flex-wrap gap-3\"><a class=\"rounded-full bg-white px-5 py-2 font-semibold text-black\" href=\"/register\">Créer un compte</a><a class=\"rounded-full border border-white/20 px-5 py-2\" href=\"/login\">Se connecter</a></div>\n    <section><h2 class=\"text-xl font-bold\">Sorties locales</h2><p class=\"text-zinc-300\">Repérez les événements à venir et partagez vos projets de sortie.</p></section>\n    <section><h2 class=\"text-xl font-bold\">Actualités et échanges en direct</h2><p class=\"text-zinc-300\">Suivez les publications de votre communauté et retrouvez vos amis dans la messagerie.</p></section>\n  </main>", {html:true}) });
    if (title) rewrite.on("title", {element: (el) => el.setInnerContent(title)})
      .on('meta[property="og:title"], meta[name="twitter:title"]',{element:(el)=>el.setAttribute("content",title)})
      .on('meta[name="description"], meta[property="og:description"], meta[name="twitter:description"]',{element:(el)=>el.setAttribute("content",description)});
    if (match?.[1] === "post" && graph) rewrite.on('meta[property="og:type"]', {element:(el)=>el.setAttribute("content","article")});
    if (image) rewrite.on('meta[property="og:image"], meta[name="twitter:image"]',{element:(el)=>el.setAttribute("content",image)});
    const headers = new Headers(response.headers);
    headers.set("Strict-Transport-Security", "max-age=31536000");
    return rewrite.transform(new Response(response.body,{status:response.status,headers}));
  }
};
