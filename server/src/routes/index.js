const express = require('express');
const rateLimit = require('express-rate-limit');
const { isLoggedIn } = require('../middleware/auth');
const { attachmentUpload } = require('../middleware/upload');
const auth = require('../controllers/auth.controller');
const users = require('../controllers/user.controller');
const chats = require('../controllers/chat.controller');
const messages = require('../controllers/message.controller');
const groups = require('../controllers/group.controller');
const keys = require('../controllers/key.controller');

const router = express.Router();
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 50, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Too many attempts, try again later' } });

// Changing keys is rare; a script hammering it (to guess nothing, but to fill the database) is slowed down
const keyLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Too many attempts, try again later' } });

router.get('/health', (_req, res) => res.json({ ok: true }));

router.post('/auth/register', authLimiter, auth.register);
router.post('/auth/login', authLimiter, auth.login);
router.get('/auth/me', isLoggedIn, auth.me);

router.get('/users', isLoggedIn, users.searchUsers);

// End-to-end encryption keys
router.get('/keys', isLoggedIn, keys.getPublicKeys);
router.get('/keys/me', isLoggedIn, keys.getMyKeys);
router.put('/keys/me', isLoggedIn, keyLimiter, keys.putMyKeys);
router.put('/keys/me/backup', isLoggedIn, keyLimiter, keys.putBackup);

router.get('/chats', isLoggedIn, chats.listChats);
router.post('/chats', isLoggedIn, chats.accessChat);
router.post('/chats/groups', isLoggedIn, groups.createGroup);
router.get('/chats/:chatId/keys', isLoggedIn, keys.getChatKeys);
router.post('/chats/:chatId/keys', isLoggedIn, keys.postChatKeys);
router.get('/chats/:chatId', isLoggedIn, chats.getChat);
router.patch('/chats/:chatId', isLoggedIn, groups.renameGroup);
router.post('/chats/:chatId/members', isLoggedIn, groups.addMembers);
router.delete('/chats/:chatId/members/:userId', isLoggedIn, groups.removeMember);
router.patch('/chats/:chatId/members/:userId', isLoggedIn, groups.setAdmin);

router.get('/messages/:chatId', isLoggedIn, messages.listMessages);
router.put('/messages/read/:chatId', isLoggedIn, messages.markChatRead);
router.post('/messages/attachments', isLoggedIn, attachmentUpload, messages.sendAttachments);

module.exports = router;
