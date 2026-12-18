const express = require('express');
const rateLimit = require('express-rate-limit');
const { isLoggedIn } = require('../middleware/auth');
const { attachmentUpload, avatarUpload } = require('../middleware/upload');
const auth = require('../controllers/auth.controller');
const users = require('../controllers/user.controller');
const chats = require('../controllers/chat.controller');
const messages = require('../controllers/message.controller');

const router = express.Router();
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 50, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Too many attempts, try again later' } });

router.get('/health', (_req, res) => res.json({ ok: true }));

router.post('/auth/register', authLimiter, auth.register);
router.post('/auth/login', authLimiter, auth.login);
router.get('/auth/me', isLoggedIn, auth.me);

router.get('/users', isLoggedIn, users.searchUsers);
router.patch('/users/me', isLoggedIn, avatarUpload, users.updateMe);

router.get('/chats', isLoggedIn, chats.listChats);
router.post('/chats', isLoggedIn, chats.accessChat);
router.patch('/chats/:chatId/settings', isLoggedIn, chats.updateChatSettings);
router.get('/chats/:chatId', isLoggedIn, chats.getChat);

router.get('/messages/:chatId/search', isLoggedIn, messages.searchInChat);
router.get('/messages/starred', isLoggedIn, messages.listStarred);
router.get('/messages/:chatId', isLoggedIn, messages.listMessages);
router.put('/messages/:messageId/star', isLoggedIn, messages.setMessageStar);
router.post('/messages/:messageId/forward', isLoggedIn, messages.forwardMessage);
router.put('/messages/read/:chatId', isLoggedIn, messages.markChatRead);
router.put('/messages/:messageId/reaction', isLoggedIn, messages.reactToMessage);
router.put('/messages/:messageId', isLoggedIn, messages.editMessageFor);
router.delete('/messages/:messageId', isLoggedIn, messages.deleteMessageFor);
router.post('/messages/attachments', isLoggedIn, attachmentUpload, messages.sendAttachments);

module.exports = router;
