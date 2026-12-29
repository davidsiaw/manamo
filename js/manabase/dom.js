/*
    Small helpers for building the page, and the API client. Everything the
    backend sends is put on the page as text (textContent), never as HTML.
*/
(function(root)
{
    "use strict";

    var L = root.ManabaseLogic;

    // h("div", { class: "x", onclick: f }, "text", child, [more children])
    function h(tag, props)
    {
        var el = document.createElement(tag);
        Object.keys(props || {}).forEach(function(key)
        {
            var value = props[key];
            if (value === null || value === undefined || value === false)
                return;
            if (key === "class")
                el.className = value;
            else if (key === "text")
                el.textContent = value;
            else if (key.indexOf("on") === 0 && typeof value === "function")
                el.addEventListener(key.substring(2), value);
            else
                el.setAttribute(key, value === true ? "" : value);
        });
        append(el, Array.prototype.slice.call(arguments, 2));
        return el;
    }

    function append(el, children)
    {
        children.forEach(function(child)
        {
            if (child === null || child === undefined || child === false)
                return;
            if (Array.isArray(child))
                append(el, child);
            else
                el.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
        });
    }

    function icon(name)
    {
        return h("i", { class: "fa fa-" + name, "aria-hidden": "true" });
    }

    /*
        KaTeX (js/vendor/katex/, from the image: bin/install-katex), loaded
        once, the first time some text has maths in it. Its script lays the
        maths out in HTML with its stylesheet and fonts.
    */
    var mathScript = null;

    function loadMath()
    {
        if (!mathScript)
            mathScript = new Promise(function(resolve, reject)
            {
                document.head.appendChild(h("link", { rel: "stylesheet", href: "js/vendor/katex/katex.min.css" }));
                var script = h("script", { src: "js/vendor/katex/katex.min.js" });
                script.onload = function() { root.katex ? resolve(root.katex) : reject(new Error("no katex in script")); };
                script.onerror = function() { reject(new Error("could not load " + script.src)); };
                document.head.appendChild(script);
            });
        return mathScript;
    }

    /*
        Text that may have maths in it (L.mathSegments): prose as text nodes,
        maths in spans that show the TeX until KaTeX has laid it out. KaTeX
        builds the elements itself from the TeX, so nothing from the backend
        is ever parsed as HTML. If KaTeX cannot be loaded, the TeX stays.
    */
    function mathText(text)
    {
        var nodes = [];
        L.mathPieces(text).forEach(function(segment)
        {
            if (segment.tex === undefined)
                return nodes.push(document.createTextNode(segment.text));

            var span = h("span", { class: segment.display ? "math math-display" : "math", text: segment.tex });
            // Punctuation touching inline maths goes with it, unbreakably.
            nodes.push(segment.before || segment.after
                ? h("span", { class: "math-with-punctuation" }, segment.before, span, segment.after)
                : span);
            loadMath().then(function(katex)
            {
                span.textContent = "";
                katex.render(segment.tex, span, { displayMode: segment.display, throwOnError: false });
            }, function() { /* the TeX stays */ });
        });
        return nodes;
    }

    /*
        Problem text: prose in paragraphs, code in read-only highlighted
        editors (the plain code is shown until the editor script loads).
        Lines kept apart by the formatter, such as list items, stay apart
        through CSS (white-space: pre-line).
    */
    function richText(text, language, className)
    {
        var box = h("div", { class: "rich-text " + (className || "") });
        L.textFormatBlocks(text).forEach(function(block)
        {
            if (!block.code)
                return block.text.split("\n\n").forEach(function(paragraph)
                {
                    var statement = L.textStatement(paragraph);
                    if (!statement)
                        return box.appendChild(h("p", {}, mathText(paragraph)));
                    // A theorem, claim or the like: set apart, label in bold.
                    box.appendChild(h("div", { class: "statement" },
                        statement.label ? h("span", { class: "statement-label", text: statement.label + " " }) : null,
                        mathText(statement.text)));
                });

            var host = h("div", { class: "code-block" }, h("pre", { text: block.text }));
            box.appendChild(host);
            new root.ManabaseRunner.CodeEditor(host, { code: block.text, language: language, readOnly: true });
        });
        return box;
    }

    // An alert box: kind is success, danger, info or warning.
    function alertBox(kind, content)
    {
        return h("div", { class: "alert alert-" + kind, role: kind === "danger" ? "alert" : "status" }, content);
    }

    function spinner(text)
    {
        return h("div", { class: "loading" }, h("span", { class: "spinner" }), text || "Loading\u2026");
    }

    /*
        JSON over fetch. Resolves to { status, body } whatever the status;
        status 0 means the server could not be reached.
    */
    function Api(baseURL)
    {
        this.baseURL = baseURL;
        this.token = null;
    }

    Api.prototype.request = function(method, path, body)
    {
        var headers = {};
        if (this.token)
            headers.Authorization = "Bearer " + this.token;
        if (body)
            headers["Content-Type"] = "application/json";

        return fetch(this.baseURL + path, { method: method, headers: headers, body: body ? JSON.stringify(body) : undefined })
            .then(function(response)
            {
                return response.text().then(function(text)
                {
                    var parsed = null;
                    try { parsed = JSON.parse(text); } catch (e) { }
                    return { status: response.status, body: parsed };
                });
            }, function()
            {
                return { status: 0, body: null };
            });
    };

    Api.prototype.get = function(path) { return this.request("GET", path); };
    Api.prototype.post = function(path, body) { return this.request("POST", path, body); };
    Api.prototype.del = function(path) { return this.request("DELETE", path); };

    // Runs a WebAuthn ceremony. Resolves to { credential } or { error }.
    function passkeyCeremony(kind, optionsJSON)
    {
        if (!root.PublicKeyCredential || !navigator.credentials)
            return Promise.resolve({ error: "This browser does not support passkeys." });

        var call = kind === "create"
            ? navigator.credentials.create({ publicKey: L.passkeysCreationOptions(optionsJSON) })
            : navigator.credentials.get({ publicKey: L.passkeysRequestOptions(optionsJSON) });

        return call.then(function(credential)
        {
            return { credential: L.passkeysCredentialToJSON(credential) };
        }, function(error)
        {
            return { error: L.passkeysErrorMessage(error) };
        });
    }

    root.ManabaseDom = {
        h: h, icon: icon, richText: richText, mathText: mathText, alertBox: alertBox, spinner: spinner,
        Api: Api, passkeyCeremony: passkeyCeremony
    };
})(this);
