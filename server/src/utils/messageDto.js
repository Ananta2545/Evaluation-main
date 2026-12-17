
const toMessageDto = (m) => {
    const o = typeof m.toObject==='function'? m.toObject():m;
    return{
        _id: String(o._id),
        chat: String(o.chat),
        sender: String(o.sender?._id || o.sender),
        content: o.content || '',
        attachments: o.attachments || [],
        type: o.type || 'text',
        status: o.status,
        createdAt: o.createdAt,
        reactions: (o.reactions || []).map((reaction) => ({
            user: String(reaction.user?._id || reaction.user),
            emoji: reaction.emoji,
        })),
    };
};

module.exports={toMessageDto};
