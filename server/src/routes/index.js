const express = require('express');
const rateLimit = require('express-rate-limit');
const { isLoggedIn } = require('../middleware/auth');
const { attachmentUpload } = require('../middleware/upload');
const auth = require('../controllers/auth.controller');
const users = require('../controllers/user.controller');
const chats = require('../controllers/chat.controller');
const messages = require('../controllers/message.controller');
const stars = require('../controllers/star.controller');

const router = express.Router();
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 50, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Too many attempts, try again later' } });

router.get('/health', (_req, res) => res.json({ ok: true }));

router.post('/auth/register', authLimiter, auth.register);
router.post('/auth/login', authLimiter, auth.login);
router.get('/auth/me', isLoggedIn, auth.me);

router.get('/users', isLoggedIn, users.searchUsers);

router.get('/chats', isLoggedIn, chats.listChats);
router.post('/chats', isLoggedIn, chats.accessChat);
router.get('/chats/:chatId', isLoggedIn, chats.getChat);

// before "/messages/:chatId", which would take "starred" for a chat id
router.get('/messages/starred', isLoggedIn, stars.listStarred);
router.get('/messages/:chatId', isLoggedIn, messages.listMessages);
router.put('/messages/read/:chatId', isLoggedIn, messages.markChatRead);
router.post('/messages/attachments', isLoggedIn, attachmentUpload, messages.sendAttachments);
router.post('/messages/:messageId/forward', isLoggedIn, messages.forwardMessage);
router.put('/messages/:messageId/star', isLoggedIn, stars.starMessage);
router.delete('/messages/:messageId/star', isLoggedIn, stars.unstarMessage);

module.exports = router;
