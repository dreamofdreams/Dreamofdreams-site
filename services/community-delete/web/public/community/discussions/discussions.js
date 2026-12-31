'use strict';

(function initializeDiscussions(root) {
    if (!root || !root.document) return;
    const origin = 'https://dod-social-auth-gateway-190c9rby.uc.gateway.dev';
    const labels = {
        'reading-circle': 'The reading circle',
        'worlds-and-wonder': 'Worlds & wonder',
        'creators-corner': 'The creators’ corner'
    };
    const doc = root.document;
    const byId = id => doc.getElementById(id);
    const tiktokBase = '/community/dashboard/api/discussions/tiktok';
    let tiktokCapability = null;
    let currentThreads = [];
    const threadCards = new Map();
    let activeCategory = 'all';
    let selectedThreadId = null;
    let sessionSequence = 0;


    function show(name, message) {
        for (const state of ['loading', 'signed-out', 'error', 'member']) {
            byId(state + '-view').hidden = state !== name;
        }
        byId('board-status').textContent = message;
        root.dispatchEvent(new root.CustomEvent('dod-community-session',{detail:{authenticated:name==='member'}}));
    }

    async function api(path, options = {}) {
        const { timeoutMs = 15000, ...requestOptions } = options;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), timeoutMs);
        try {
            const response = await root.fetch(origin + path, {
                credentials: 'include', cache: 'no-store',
                headers: { Accept: 'application/json', ...(requestOptions.body ? { 'Content-Type': 'application/json' } : {}) },
                ...requestOptions, signal: controller.signal
            });
            if (response.status === 401) {root.dispatchEvent(new root.CustomEvent('dod-community-signed-out'));throw new Error('LOGIN_REQUIRED');}
            if (response.status === 403 && requestOptions.method === 'DELETE') throw new Error('NOT_CONTENT_OWNER');
            if (response.status === 429) throw new Error('PLEASE_WAIT');
            if (!response.ok) throw new Error('SERVICE_UNAVAILABLE');
            return response.json();
        } finally { clearTimeout(timeout); }
    }

    function element(tag, className, content) {
        const node = doc.createElement(tag);
        if (className) node.className = className;
        if (content !== undefined) node.textContent = content;
        return node;
    }

    function formatDate(timestamp) {
        return Number.isFinite(timestamp) ? new Date(timestamp).toLocaleDateString() : '';
    }

    function describeError(error) {
        if (error.message === 'NOT_CONTENT_OWNER') return 'You can only delete your own contributions.';
        if (error.message === 'PLEASE_WAIT') return 'Please wait a moment before posting again.';
        if (error.message === 'LOGIN_REQUIRED') return 'Your session ended. Return to community login and try again.';
        return 'The discussion service is unavailable. Please try again.';
    }

    async function loadTikTokCapability() {
        // The posting service is optional. Older gateways return 404; in that case
        // keep the existing board fully functional and do not advertise posting.
        try {
            const result = await api(tiktokBase + '/capabilities', { timeoutMs: 15000 });
            tiktokCapability = result?.enabled === true && typeof result.memberId === 'string' ? result : null;
        } catch (_) { tiktokCapability = null; }
    }

    function describeTikTokStatus(status, mode, detail = {}) {
        if (status === 'PUBLISH_COMPLETE') return 'TikTok confirms this post was published.';
        if (status === 'REJECTED') {
            const help={
                unaudited_client_can_only_post_to_private_accounts:'TikTok requires its Content Posting API audit before this audience is allowed.',
                privacy_level_option_mismatch:'TikTok’s audience options changed. Reopen the sharing form and choose an available audience.',
                scope_not_authorized:'Reconnect TikTok to renew posting permission.',
                access_token_invalid:'Reconnect TikTok to renew your connection.',
                spam_risk_too_many_posts:'TikTok’s daily posting limit has been reached. Try again later.'
            };
            return (help[detail.failReason] || 'TikTok rejected this request.') + (detail.failReason ? ' Error: '+detail.failReason+'.' : '');
        }
        if (status === 'UNKNOWN') return 'TikTok did not confirm this request. Check your TikTok profile before trying again.';
        if (status === 'TRANSFER_FAILED') return detail.failureStage === 'INITIALIZE' ?
            'TikTok did not confirm acceptance of this older attempt. Its error reason was not saved. Check your TikTok profile before trying again.' :
            'The video transfer was not confirmed. Use Check TikTok status and check your TikTok profile before trying again.';
        if (status === 'FAILED') return 'TikTok reports that this post failed. You can try again.';
        if (status === 'INBOX_DELIVERED') return 'Sent to your TikTok inbox. Open TikTok to finish editing and posting.';
        if (status === 'PROCESSING' || status === 'PENDING') return 'TikTok is processing this media. Publication is not confirmed yet.';
        return 'TikTok status is not available. Publication is not confirmed.';
    }

    async function trackTikTokAttempt(attemptId, output, mode) {
        // Poll for a limited period. The member can reopen the action to check
        // later; a network error must never be presented as a successful post.
        for (let count = 0; count < 12; count++) {
            if (count) await new Promise(resolve => root.setTimeout(resolve, 5000));
            try {
                const result = await api(tiktokBase + '/posts/status?attemptId=' + encodeURIComponent(attemptId));
                output.textContent = describeTikTokStatus(result.status, mode, result);
                if (['PUBLISH_COMPLETE', 'FAILED', 'INBOX_DELIVERED', 'TRANSFER_FAILED', 'REJECTED', 'UNKNOWN'].includes(result.status)) return;
            } catch (_) {
                output.textContent = 'Unable to check TikTok’s status. Please check again later; posting is unconfirmed.';
                return;
            }
        }
        output.textContent = 'TikTok is still processing this media. Posting is not confirmed yet.';
    }

    async function showTikTokShare(item, entry, threadId) {
        const panel = element('div', 'tiktok-share-panel');
        const status = element('p', 'board-message');
        status.setAttribute('role', 'status');
        panel.append(status);
        item.append(panel);
        try {
            const result = await api(tiktokBase + '/creator?threadId=' + encodeURIComponent(threadId) +
                '&mediaId=' + encodeURIComponent(entry.id));
            if (result.connected !== true) {
                const connect = element('a', 'secondary-button', 'Connect my TikTok');
                connect.href = origin + '/community/discussions/tiktok/connect';
                status.textContent = 'Connect your TikTok account and grant posting permission to continue.';
                panel.append(connect);
                return;
            }
            const form = element('form', 'tiktok-share-form');
            const heading = element('p', 'board-meta', 'Posting as ' + (typeof result.creatorName === 'string' ? result.creatorName : 'your TikTok account'));
            const captionLabel = element('label', '', 'Caption (edit before sharing)');
            const caption = element('textarea');
            caption.maxLength = 2200;
            caption.rows = 3;
            captionLabel.append(caption);
            const modeLabel = element('label', '', 'How would you like to share?');
            const mode = element('select');
            for (const [value, title] of [['DIRECT_POST', 'Post to my TikTok'], ['MEDIA_UPLOAD', 'Send to TikTok for me to finish']]) {
                if (!result.modes?.includes(value)) continue;
                if (value === 'DIRECT_POST' && !result.privacyOptions?.length) continue;
                const option = element('option', '', title);
                option.value = value;
                mode.append(option);
            }
            modeLabel.append(mode);
            const privacyLabel = element('label', '', 'Who can view this on TikTok?');
            const privacy = element('select');
            const privacyPlaceholder=element('option','','Choose who can view this post');privacyPlaceholder.value='';privacy.append(privacyPlaceholder);
            for (const value of result.privacyOptions || []) {
                if (!['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY'].includes(value)) continue;
                const option = element('option', '', ({ PUBLIC_TO_EVERYONE: 'Everyone', MUTUAL_FOLLOW_FRIENDS: 'Friends',
                    FOLLOWER_OF_CREATOR: 'Followers', SELF_ONLY: 'Only me' })[value]);
                option.value = value;
                privacy.append(option);
            }
            privacyLabel.append(privacy);
            if (!mode.options.length) { status.textContent = 'TikTok posting is currently unavailable for this account.'; return; }
            const updatePrivacy = () => { privacyLabel.hidden = mode.value !== 'DIRECT_POST'; };
            mode.addEventListener('change', updatePrivacy);
            updatePrivacy();
            const settings=element('div');
            const toggles={};
            for(const [name,label,disabled] of [
                ['allowComments','Allow comments',result.commentDisabled],
                ['allowDuet','Allow Duet',result.duetDisabled || entry.type.startsWith('image/')],
                ['allowStitch','Allow Stitch',result.stitchDisabled || entry.type.startsWith('image/')],
                ['isAigc','This media is AI generated',false],
                ['brandOrganic','Promotional content for my own brand',false],
                ['brandContent','Paid partnership or branded content',false],
                ['musicConsent',"I agree to TikTok’s Music Usage Confirmation and, for branded content, its Branded Content Policy.",false]
            ]) {const labelEl=element('label','media-share-option');const input=element('input');input.type='checkbox';input.disabled=!!disabled;toggles[name]=input;labelEl.append(input,doc.createTextNode(' '+label));settings.append(labelEl);}
            const musicLink=element('a','','TikTok Music Usage Confirmation');musicLink.href='https://www.tiktok.com/legal/page/global/music-usage-confirmation/en';musicLink.target='_blank';musicLink.rel='noopener';settings.append(musicLink, doc.createTextNode(' · '));
            const brandLink=element('a','','TikTok Branded Content Policy');brandLink.href='https://www.tiktok.com/legal/page/global/bc-policy/en';brandLink.target='_blank';brandLink.rel='noopener';settings.append(brandLink);
            const confirm = element('label', 'media-share-option');
            const checkbox = element('input');
            checkbox.type = 'checkbox';
            checkbox.required = true;
            confirm.append(checkbox, doc.createTextNode(' I confirm that I want to send this media to my TikTok account.'));
            const submit = element('button', 'primary-button', 'Continue to TikTok');
            submit.type = 'submit';
            const requestId = root.crypto.randomUUID();
            const notice = element('p', 'board-muted', 'TikTok may take a few minutes to process a post. Sending it to your inbox requires you to finish posting in TikTok.');
            form.append(heading, captionLabel, modeLabel, privacyLabel, settings, confirm, notice, submit);
            const showShareStatus = message => { status.textContent = message; status.scrollIntoView({block: "nearest", behavior: "smooth"}); };
            panel.append(form, status);
            status.textContent = '';
            form.addEventListener('submit', async event => {
                event.preventDefault();
                if (!checkbox.checked || (mode.value === 'DIRECT_POST' && (!privacy.value || !toggles.musicConsent.checked))) {showShareStatus('Choose an audience and confirm music usage before posting.');return;}
                if (mode.value==='DIRECT_POST' && toggles.brandContent.checked && privacy.value==='SELF_ONLY') {showShareStatus('Branded content cannot use Only me. Choose another audience or send to TikTok to finish.');return;}
                submit.disabled = true;
                showShareStatus('Checking your video and sending media to TikTok… Please keep this tab open.');
                try {
                    const posted = await api(tiktokBase + '/posts', { timeoutMs: 150000, method: 'POST', body: JSON.stringify({
                        threadId, mediaId: entry.id, mode: mode.value, caption: caption.value,
                        privacyLevel: mode.value === 'DIRECT_POST' ? privacy.value : undefined,
                        confirmed: true, requestId,
                        ...Object.fromEntries(Object.entries(toggles).map(([name,input])=>[name,input.checked])),
                        duration: item.querySelector('video')?.duration
                    }) });
                    if (typeof posted.attemptId !== 'string' || !posted.attemptId) throw new Error('INVALID_RESULT');
                    for (const previous of item.querySelectorAll('.previous-share-status')) previous.remove();
                    status.textContent = describeTikTokStatus(posted.status, mode.value, posted);
                    form.remove();
                    if (!['PUBLISH_COMPLETE', 'FAILED', 'INBOX_DELIVERED', 'TRANSFER_FAILED', 'REJECTED', 'UNKNOWN'].includes(posted.status)) {
                        await trackTikTokAttempt(posted.attemptId, status, mode.value);
                    }
                    const check = element('button', 'secondary-button', 'Check TikTok status');
                    check.type = 'button';
                    check.addEventListener('click', async () => {
                        check.disabled = true;
                        try {
                            const latest = await api(tiktokBase + '/posts/status?attemptId=' + encodeURIComponent(posted.attemptId));
                            status.textContent = describeTikTokStatus(latest.status, mode.value, latest);
                        } catch (_) { status.textContent = 'Unable to check TikTok’s status. Posting is unconfirmed.'; }
                        finally { check.disabled = false; }
                    });
                    panel.append(check);
                } catch (error) {
                    status.textContent = error.message === 'LOGIN_REQUIRED' ? describeError(error) :
                        'TikTok did not confirm the request. Check your TikTok account before trying again.';
                    submit.disabled = false;
                }
            });
        } catch (error) {
            status.textContent = error.message === 'LOGIN_REQUIRED' ? describeError(error) :
                'TikTok connection is unavailable. Your discussion media is safe.';
        }
    }

    function deleteControl(container, entry, path, label, onDeleted) {
        if (entry.canDelete !== true || entry.deleted) return;
        const button = element('button', 'secondary-button content-delete', label);
        button.type = 'button';
        const message = element('p', 'board-message delete-message');
        message.setAttribute('role', 'status');
        button.addEventListener('click', async () => {
            if (!root.confirm(label + '? This cannot be undone. The topic and other members’ contributions will remain.')) return;
            const sequence = sessionSequence;
            button.disabled = true;
            message.textContent = 'Deleting…';
            try {
                await api('/community/dashboard/api/discussions/' + path, {method: 'DELETE'});
                if (sequence !== sessionSequence || !container.isConnected) return;
                onDeleted();
                message.textContent = 'Deleted.';
                button.remove();
            } catch (error) {
                if (sequence !== sessionSequence) return;
                message.textContent = error.message === 'NOT_CONTENT_OWNER' || error.message === 'LOGIN_REQUIRED' ?
                    describeError(error) : 'Unable to finish deletion. Please retry; the topic and replies are safe.';
                button.disabled = false;
            }
        });
        container.append(button, message);
    }

    function renderReplies(container, replies, threadId) {
        container.replaceChildren();
        if (!replies.length) container.append(element('p', 'board-muted', 'Be the first to reply.'));
        for (const reply of replies) {
            const card = element('div', 'reply-card');
            card.append(element('p', 'board-meta', reply.author + ' · ' + formatDate(reply.createdAt)));
            const body = element('p', 'board-text', reply.deleted ? 'This reply was deleted by its author.' : reply.body);
            card.append(body);
            deleteControl(card, reply, 'replies?threadId=' + encodeURIComponent(threadId) + '&id=' + encodeURIComponent(reply.id), 'Delete my reply', () => {reply.deleted = true; reply.body = ''; reply.canDelete = false; body.textContent = 'This reply was deleted by its author.';});
            container.append(card);
        }
    }

    function renderMedia(container, media, threadId, attempts = []) {
        container.replaceChildren();
        if (!media.length) container.append(element('p', 'board-muted', 'No media in this conversation yet.'));
        for (const entry of media) {
            const item = element('figure', 'board-media-item');
            const source = origin + '/community/dashboard/api/discussions/media/file?threadId=' +
                encodeURIComponent(threadId) + '&id=' + encodeURIComponent(entry.id) +
                (entry.type.startsWith('image/') && entry.size > 20 * 1024 * 1024 ? '&preview=1' : '');
            const content = element(entry.type.startsWith('video/') ? 'video' : 'img');
            content.crossOrigin = 'use-credentials';
            if (entry.type.startsWith('video/')) {
                content.controls = true;
                content.preload = 'metadata';
            } else { content.alt = 'Media shared by ' + entry.author; content.loading = 'lazy'; }
            content.src = source;
            item.append(content);
            item.append(element('figcaption', 'board-meta', entry.author + ' · ' + formatDate(entry.createdAt) +
                (entry.allowTikTokReshare ? ' · TikTok resharing permitted by uploader' : '')));
            if (tiktokCapability && (entry.ownerId === tiktokCapability.memberId || entry.allowTikTokReshare === true)) {
                const last = attempts.find(attempt => attempt.mediaId === entry.id);
                if (last && typeof last.attemptId === 'string') {
                    const result = element('p', 'board-message', describeTikTokStatus(last.status, last.mode, last));
                    result.setAttribute('role', 'status');
                    const check = element('button', 'secondary-button tiktok-share-button', 'Check TikTok status');
                    check.type = 'button';
                    check.addEventListener('click', async () => {
                        check.disabled = true;
                        try {
                            const update = await api(tiktokBase + '/posts/status?attemptId=' + encodeURIComponent(last.attemptId));
                            result.textContent = describeTikTokStatus(update.status, last.mode, update);
                        } catch (_) { result.textContent = 'Unable to check TikTok’s status. Posting is unconfirmed.'; }
                        finally { check.disabled = false; }
                    });
                    result.classList.add('previous-share-status');
                    check.classList.add('previous-share-status');
                    item.append(result, check);
                }
                const action = element('button', 'secondary-button tiktok-share-button', 'Share to my TikTok');
                action.type = 'button';
                action.addEventListener('click', () => {
                    action.disabled = true;
                    showTikTokShare(item, entry, threadId);
                });
                item.append(action);
            }
            deleteControl(item, entry, 'media?threadId=' + encodeURIComponent(threadId) + '&id=' + encodeURIComponent(entry.id),
                entry.type.startsWith('video/') ? 'Delete my video' : 'Delete my image', () => {
                    if (content.tagName === 'VIDEO') { content.pause(); content.removeAttribute('src'); content.load(); }
                    else content.removeAttribute('src');
                    item.replaceChildren(element('p', 'board-muted', 'This media was deleted by its uploader.'));
                });
            container.append(item);
        }
    }

    function renderThread(thread) {
        const card = element('article', 'thread-card');
        card.append(element('p', 'board-meta', (labels[thread.topic] || 'Discussion') + ' · ' + thread.author + ' · ' + formatDate(thread.createdAt)));
        const title = element('h3', '', thread.title);
        title.tabIndex = -1;
        card.append(title);
        const bodyPreview = element('p', 'board-text thread-preview', thread.deleted ? 'This post was deleted by its author.' : thread.body);
        card.append(bodyPreview);
        const postActions = element('div', 'post-delete-actions');
        deleteControl(postActions, thread, 'threads/content?threadId=' + encodeURIComponent(thread.id), 'Delete my post', () => {
            thread.body = ''; thread.deleted = true; thread.canDelete = false;
            bodyPreview.textContent = 'This post was deleted by its author.';
        });
        card.append(postActions);
        const toggle = element('button', 'secondary-button thread-toggle', 'View topic');
        toggle.type = 'button';
        const detail = element('div', 'thread-detail');
        detail.hidden = true;
        detail.id = 'discussion-' + thread.id;
        toggle.setAttribute('aria-controls', detail.id);
        toggle.setAttribute('aria-expanded', 'false');
        const replies = element('div', 'reply-list');
        const form = element('form', 'reply-form');
        const label = element('label', '', 'Write a reply');
        const input = element('textarea');
        input.required = true;
        input.maxLength = 2000;
        input.rows = 3;
        label.append(input);
        const submit = element('button', 'primary-button', 'Post reply');
        submit.type = 'submit';
        const message = element('p', 'board-message');
        message.setAttribute('role', 'status');
        form.append(label, submit, message);
        const mediaSection = element('section', 'discussion-attachments');
        const mediaHeading = element('h4', 'board-media-heading', 'Photos & videos');
        const mediaIntro = element('p', 'board-muted', 'Photos and videos shared in this topic appear here.');
        const mediaList = element('div', 'board-media-list');
        const upload = element('form', 'media-upload-form');
        const fileLabel = element('label', '', 'Add a photo or short video');
        const file = element('input');
        file.type = 'file';
        file.accept = 'image/jpeg,image/png,image/webp,video/mp4,video/webm';
        file.required = true;
        fileLabel.append(file);
        const shareLabel = element('label', 'media-share-option');
        const share = element('input');
        share.type = 'checkbox';
        shareLabel.append(share, doc.createTextNode(tiktokCapability ?
            ' Allow other members to share this media to their TikTok accounts' :
            ' Allow other members to share this media to TikTok when that feature is available'));
        const uploadButton = element('button', 'primary-button', 'Add media to topic');
        uploadButton.type = 'submit';
        const uploadMessage = element('p', 'board-message');
        uploadMessage.setAttribute('role', 'status');
        const progress=element('progress');progress.max=100;progress.value=0;progress.hidden=true;progress.setAttribute('aria-label','Media upload progress');
        const pause=element('button','secondary-button','Pause upload');pause.type='button';pause.hidden=true;
        let activeUpload=null;pause.addEventListener('click',()=>activeUpload?.abort());
        const fileHint=element('p','board-muted','Photos: up to 300 MB. MP4 or WebM videos: up to 4 GB. Interrupted large uploads can resume when you select the same file.');
        const mediaType=selected=>['image/jpeg','image/png','image/webp','video/mp4','video/webm'].includes(selected?.type)?selected.type:({'jpg':'image/jpeg','jpeg':'image/jpeg','png':'image/png','webp':'image/webp','mp4':'video/mp4','webm':'video/webm'})[selected?.name?.split('.').pop().toLowerCase()];
        file.addEventListener('change',()=>{const selected=file.files[0];uploadMessage.textContent=selected?'Selected '+selected.name+' ('+(selected.size/1000000).toFixed(1)+' MB).':'';});
        upload.append(fileLabel, fileHint, shareLabel, uploadMessage, progress, uploadButton, pause);
        const repliesHeading = element('h4', 'replies-heading', 'Replies');
        const addMedia = element('details', 'attach-composer');
        addMedia.append(element('summary', '', 'Attach a photo or video'), upload);
        mediaSection.append(mediaHeading, mediaIntro, mediaList, addMedia);
        detail.append(mediaSection, repliesHeading, replies, form);
        card.append(toggle, detail);

        async function loadReplies() {
            replies.textContent = 'Loading the conversation…';
            try {
                const result = await api('/community/dashboard/api/discussions/replies?threadId=' + encodeURIComponent(thread.id));
                renderReplies(replies, result.replies, thread.id);
                repliesHeading.textContent = 'Replies (' + result.replies.length + ')';
            } catch (error) { replies.textContent = describeError(error); }
        }
        async function loadMedia() {
            mediaList.textContent = 'Loading photos and videos…';
            try {
                const result = await api('/community/dashboard/api/discussions/media?threadId=' + encodeURIComponent(thread.id));
                let attempts = [];
                if (tiktokCapability) {
                    try {
                        const history = await api(tiktokBase + '/posts?threadId=' + encodeURIComponent(thread.id));
                        if (Array.isArray(history.posts)) attempts = history.posts;
                    } catch (_) { /* TikTok status availability must not hide board media. */ }
                }
                renderMedia(mediaList, result.media, thread.id, attempts);
                mediaHeading.textContent = 'Photos & videos (' + result.media.length + ')';
            } catch (error) { mediaList.textContent = describeError(error) + ' Use Refresh topic to try again.'; }
        }
        card.setSelected = selected => {
            detail.hidden = !selected;
            postActions.hidden = !selected;
            toggle.hidden = selected;
            toggle.setAttribute('aria-expanded', String(selected));
            bodyPreview.classList.toggle('thread-preview', !selected);
        };
        card.refreshTopic = () => Promise.all([loadReplies(), loadMedia()]);
        card.cancelUpload = () => activeUpload?.abort();
        card.focusTitle = () => title.focus({ preventScroll: true });
        toggle.addEventListener('click', () => selectThread(thread.id, true));
        upload.addEventListener('submit', async event => {
            event.preventDefault();
            const selected = file.files[0];
            const type=mediaType(selected);
            if (!selected || !type || selected.size<=0 || selected.size > (type.startsWith('video/')?4000000000:300000000)) {
                uploadMessage.textContent = 'Choose a photo up to 300 MB or an MP4/WebM video up to 4 GB.';
                return;
            }
            const resumable = type.startsWith('video/') || selected.size > 20 * 1024 * 1024;
            uploadButton.disabled = true;file.disabled=true;share.disabled=true;
            uploadMessage.textContent = 'Saving media to the reading room…';
            const controller = new AbortController();
            const timeout = resumable?null:setTimeout(() => controller.abort(), 120000);
            activeUpload=controller;
            try {
                if(resumable) {
                    pause.hidden=false;progress.hidden=false;
                    await (root.DODLargeMediaUpload || root.DODLargeVideoUpload)({file:selected,type,threadId:thread.id,allowTikTokReshare:share.checked,signal:controller.signal,onProgress:(sent,total)=>{progress.value=sent/total*100;uploadMessage.textContent='Uploading '+(type.startsWith('image/')?'photo':'video')+': '+Math.floor(sent/total*100)+'% ('+(sent/1000000).toFixed(1)+' of '+(total/1000000).toFixed(1)+' MB). Keep this tab open.';}});
                } else {
                const response = await root.fetch(origin + '/community/dashboard/api/discussions/media', {
                    method: 'POST', credentials: 'include', cache: 'no-store',
                    headers: { 'Content-Type': 'application/octet-stream', 'X-Media-Type': type,
                        'X-Discussion-Thread': thread.id, 'X-Allow-TikTok-Reshare': String(share.checked) },
                    body: selected, signal: controller.signal
                });
                if (response.status === 401) throw new Error('LOGIN_REQUIRED');
                if (response.status === 403 && requestOptions.method === 'DELETE') throw new Error('NOT_CONTENT_OWNER');
            if (response.status === 429) throw new Error('PLEASE_WAIT');
                if (!response.ok) throw new Error('SERVICE_UNAVAILABLE');
                }
                file.value = '';
                share.checked = false;
                uploadMessage.textContent = 'Media added to this topic.';
                await loadMedia();
            } catch (error) { uploadMessage.textContent=error.name==='AbortError'?'Upload paused. Select the same file and press Add media to topic to resume.':error.message==='UPLOAD_EXPIRED'?'This upload expired. Start it again.':error.message==='LOGIN_REQUIRED'?describeError(error):'Upload interrupted. Keep or reselect the same file, then press Add media to topic to resume.'; }
            finally { if(timeout)clearTimeout(timeout);activeUpload=null;pause.hidden=true;uploadButton.disabled=false;file.disabled=false;share.disabled=false; }
        });
        form.addEventListener('submit', async event => {
            event.preventDefault();
            submit.disabled = true;
            message.textContent = 'Posting your reply…';
            try {
                await api('/community/dashboard/api/discussions/replies', {
                    method: 'POST', body: JSON.stringify({ threadId: thread.id, body: input.value })
                });
                input.value = '';
                message.textContent = 'Reply posted.';
                await loadReplies();
            } catch (error) { message.textContent = describeError(error); }
            finally { submit.disabled = false; }
        });
        return card;
    }

    function selectThread(id, updateHash = false, moveFocus = true) {
        const thread = currentThreads.find(entry => entry.id === id);
        if (!thread) return;
        selectedThreadId = id;
        if (!threadCards.has(id)) threadCards.set(id, renderThread(thread));
        const card = threadCards.get(id);
        card.setSelected(true);
        byId('topic-detail').replaceChildren(card);
        byId('topic-browser').hidden = true;
        byId('selected-topic').hidden = false;
        byId('discussion-feedback').textContent = '';
        if (updateHash) root.location.hash = 'topic=' + encodeURIComponent(id);
        card.refreshTopic();
        if (moveFocus) {
            byId('selected-topic').scrollIntoView({ block: 'start', behavior: 'smooth' });
            card.focusTitle();
        }
    }

    function showTopics(updateHash = false, moveFocus = true) {
        selectedThreadId = null;
        byId('selected-topic').hidden = true;
        byId('topic-detail').replaceChildren();
        byId('topic-browser').hidden = false;
        if (updateHash && root.location.hash) root.location.hash = '';
        renderThreads();
        if (moveFocus) byId('discussion-search').focus({ preventScroll: true });
    }

    async function readTopicHash() {
        const id = new URLSearchParams(root.location.hash.slice(1)).get('topic');
        if (id && id !== selectedThreadId) {
            if (currentThreads.some(thread => thread.id === id)) selectThread(id, false);
            else if(!byId('member-view').hidden) {
                try {
                    const expectedHash=root.location.hash,expectedSession=sessionSequence;
                    const result=await api('/community/dashboard/api/discussions/threads?threadId='+encodeURIComponent(id));
                    if(root.location.hash!==expectedHash||sessionSequence!==expectedSession||byId('member-view').hidden)return;
                    const thread=result.threads?.find(entry=>entry.id===id);
                    if(!thread)throw Error('NOT_FOUND');
                    currentThreads.push(thread);selectThread(id,false);
                } catch(_) {showTopics(false,false);byId('discussion-feedback').textContent='This topic is no longer available. Choose a topic below.';}
            }
        } else if (!id && selectedThreadId) showTopics(false);
    }

    function renderThreads() {
        const query = byId('discussion-search').value.trim().toLocaleLowerCase();
        const filtered = currentThreads.filter(thread =>
            (activeCategory === 'all' || thread.topic === activeCategory) &&
            [thread.title, thread.body, thread.author].join(' ').toLocaleLowerCase().includes(query));
        filtered.sort((a,b) => byId('discussion-sort').value === 'oldest' ? a.createdAt-b.createdAt : b.createdAt-a.createdAt);
        const list = byId('thread-list');
        list.replaceChildren();
        for (const thread of filtered) {
            if (!threadCards.has(thread.id)) threadCards.set(thread.id, renderThread(thread));
            const card = threadCards.get(thread.id);
            if (selectedThreadId !== thread.id) {
                card.setSelected(false);
                list.append(card);
            }
        }
        if (!filtered.length) {
            const empty = element('div', 'empty-discussions');
            empty.append(element('h3', '', query ? 'No matching topics' : 'Start the conversation'),
                element('p', '', query ? 'Try another search or category.' : 'Start a topic and invite others to share their thoughts, photos, and videos.'));
            list.append(empty);
        }
        byId('conversations-title').textContent = activeCategory === 'all' ? 'Choose a topic' : labels[activeCategory];
        byId('discussion-count').textContent = filtered.length + (filtered.length === 1 ? ' topic' : ' topics') +
            (currentThreads.length >= 40 ? ' · Browsing the latest 40' : '');
        doc.querySelectorAll('[data-topic-filter]').forEach(button => {
            button.setAttribute('aria-pressed', String(button.dataset.topicFilter === activeCategory));
        });
    }

    async function loadThreads() {
        const expectedSession=sessionSequence;
        const refreshButton = byId('refresh-discussions');
        refreshButton.disabled = true;
        byId('discussion-feedback').textContent = 'Loading discussions…';
        try {
            const result = await api('/community/dashboard/api/discussions/threads');
            if(sessionSequence!==expectedSession||byId('member-view').hidden)return;
            currentThreads = result.threads;
            renderThreads();
            byId('discussion-feedback').textContent = '';
            readTopicHash();
        } catch (error) { byId('discussion-feedback').textContent = describeError(error); }
        finally { refreshButton.disabled = false; }
    }

    function openComposer(open) {
        byId('new-thread').hidden = !open;
        byId('start-discussion').setAttribute('aria-expanded', String(open));
        if (open) {
            byId('new-thread').scrollIntoView({block:'nearest',behavior:'smooth'});
            if (activeCategory !== 'all') byId('thread-topic').value = activeCategory;
            byId('thread-title').focus({preventScroll:true});
        } else byId('start-discussion').focus({preventScroll:true});
    }

    async function refresh() {
        const sequence=++sessionSequence;
        show('loading', 'Checking your community membership.');
        try {
            const profile = await api('/community/dashboard/api/auth/me');
            if(sequence!==sessionSequence)return;
            const name = profile?.user?.displayName;
            if (profile.authenticated !== true || typeof name !== 'string' || !name.trim() ||
                !['email', 'google', 'tiktok'].includes(profile.user.provider)) throw new Error('INVALID_PROFILE');
            byId('member-name').textContent = name.trim();
            show('member', 'Welcome to the reading room, ' + name.trim() + '.');
            await loadTikTokCapability();
            if(sequence!==sessionSequence)return;
            await loadThreads();
        } catch (error) {
            if(sequence!==sessionSequence)return;
            if (error.message === 'LOGIN_REQUIRED') show('signed-out', 'Log in to enter the reading room.');
            else show('error', 'The reading room could not check your membership. Please try again.');
        }
    }

    function start() {
        byId('retry-button').addEventListener('click', refresh);
        byId('start-discussion').addEventListener('click', () => openComposer(true));
        byId('cancel-discussion').addEventListener('click', () => openComposer(false));
        byId('refresh-discussions').addEventListener('click', loadThreads);
        byId('discussion-search').addEventListener('input', renderThreads);
        byId('discussion-sort').addEventListener('change', renderThreads);
        byId('back-to-topics').addEventListener('click', () => showTopics(true));
        byId('refresh-topic').addEventListener('click', async () => {
            const button = byId('refresh-topic');
            button.disabled = true;
            try { await threadCards.get(selectedThreadId)?.refreshTopic(); }
            finally { button.disabled = false; }
        });
        doc.querySelectorAll('[data-topic-filter]').forEach(button => {
            button.addEventListener('click', () => {
                activeCategory = button.dataset.topicFilter;
                renderThreads();
            });
        });
        root.addEventListener('hashchange', readTopicHash);
        root.addEventListener('dod-community-signed-out',()=>{++sessionSequence;for(const card of threadCards.values())card.cancelUpload?.();currentThreads=[];selectedThreadId=null;threadCards.clear();byId('thread-list').replaceChildren();byId('topic-detail').replaceChildren();byId('new-thread').reset();show('signed-out','You have been signed out.');});
        byId('new-thread').addEventListener('submit', async event => {
            event.preventDefault();
            const button = event.currentTarget.querySelector('button[type=submit]');
            const message = byId('thread-message');
            button.disabled = true;
            message.textContent = 'Posting your discussion…';
            try {
                const posted = await api('/community/dashboard/api/discussions/threads', {
                    method: 'POST', body: JSON.stringify({
                        topic: byId('thread-topic').value, title: byId('thread-title').value,
                        body: byId('thread-body').value
                    })
                });
                byId('thread-title').value = '';
                byId('thread-body').value = '';
                byId('discussion-search').value = '';
                activeCategory = 'all';
                byId('discussion-sort').value = 'newest';
                message.textContent = '';
                openComposer(false);
                await loadThreads();
                const createdId = posted.thread?.id;
                if (createdId) selectThread(createdId, true);
                byId('discussion-feedback').textContent = 'Your topic is live. You can now add photos or videos.';
            } catch (error) { message.textContent = describeError(error); }
            finally { button.disabled = false; }
        });
        refresh();
    }
    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
})(typeof globalThis !== 'undefined' ? globalThis : this);

