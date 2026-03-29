const { Client } = require('discord.js-selfbot-v13');
const fs = require('fs');
const path = require('path');
const config = require('./config.json');

// Bot configuration
const SOURCE_SERVER_ID = config.sourceServerId;
const SOURCE_CHANNEL_ID = config.sourceChannelId;
const TARGET_SERVER_ID = config.targetServerId;
const TARGET_CHANNEL_ID = config.targetChannelId;
const USER_BOT_MAP_FILE = './user_bot_map.json';

// Load bot tokens from config
const botTokens = config.botTokens;
const botClients = [];

// Track last user handled by each bot
const lastUserHandled = {};

// Load or initialize user to bot mapping
let userToBotMap = {};
try {
  if (fs.existsSync(USER_BOT_MAP_FILE)) {
    userToBotMap = JSON.parse(fs.readFileSync(USER_BOT_MAP_FILE, 'utf8'));
    console.log(`Loaded ${Object.keys(userToBotMap).length} user-bot mappings from file`);
  } else {
    console.log('No existing user-bot mappings found, starting fresh');
  }
} catch (error) {
  console.error('Error loading user-bot mappings:', error);
}

// Initialize all bot clients
botTokens.forEach((token, index) => {
  const client = new Client({
    checkUpdate: false,
  });
  
  client.botIndex = index;
  client.lastUsedTime = Date.now() - (index * 1000); // Stagger initial times by 1 second
  botClients.push(client);

  client.on('ready', () => {
    console.log(`Bot ${index + 1} (${client.user.tag}) is ready!`);
  });

  client.login(token).catch(err => {
    console.error(`Bot ${index + 1} failed to login:`, err);
  });
});

// Wait for all bots to be ready before setting up message listener
setTimeout(() => {
  console.log("Setting up message listener...");
  
  // Set up message listener on the first bot
  if (botClients.length > 0 && botClients[0].user) {
    const mainClient = botClients[0];
    
    mainClient.on('messageCreate', async (message) => {
      try {
        // Ignore messages from bots, DMs, and messages from other servers/channels
        if (message.author.bot || !message.guild || message.guild.id !== SOURCE_SERVER_ID || message.channel.id !== SOURCE_CHANNEL_ID) {
          return;
        }

        console.log(`Received message from ${message.author.tag}: "${message.content.substring(0, 30)}${message.content.length > 30 ? '...' : ''}"`);

        const userId = message.author.id;
        const targetGuild = mainClient.guilds.cache.get(TARGET_SERVER_ID);
        
        if (!targetGuild) {
          console.error('Target guild not found');
          return;
        }
        
        const targetChannel = targetGuild.channels.cache.get(TARGET_CHANNEL_ID);
        
        if (!targetChannel) {
          console.error('Target channel not found');
          return;
        }

        console.log(`Found target channel: ${targetChannel.name}`);

        // Determine which bot should send this message
        let botIndex;
        
        // Check if user is already mapped to a bot
        if (userToBotMap[userId] !== undefined) {
          // User has sent messages before, use the same bot
          botIndex = userToBotMap[userId];
          console.log(`User ${message.author.tag} already mapped to Bot ${botIndex + 1}`);
        } else {
          // This is a new user, need to assign a bot
          console.log(`Finding bot for new user ${message.author.tag}`);
          
          // For simplicity, just alternate between available bots
          // This is a more straightforward approach that should work reliably
          const userCount = Object.keys(userToBotMap).length;
          botIndex = userCount % botClients.length;
          
          console.log(`Assigning Bot ${botIndex + 1} to new user based on simple rotation`);
          
          // Assign this bot to the user
          userToBotMap[userId] = botIndex;
          
          // Save the updated mapping to file
          try {
            fs.writeFileSync(USER_BOT_MAP_FILE, JSON.stringify(userToBotMap, null, 2));
            console.log('User-bot mappings saved to file');
          } catch (error) {
            console.error('Error saving user-bot mappings:', error);
          }
        }

        // Update last user handled by this bot
        lastUserHandled[botIndex] = userId;

        const bot = botClients[botIndex];
        
        if (!bot) {
          console.error(`Bot ${botIndex + 1} not found in botClients array`);
          return;
        }
        
        if (!bot.user) {
          console.error(`Bot ${botIndex + 1} is not properly logged in`);
          return;
        }
        
        console.log(`Selected Bot ${botIndex + 1} (${bot.user.tag}) to send the message`);

        try {
          // Update last used time for this bot
          bot.lastUsedTime = Date.now();
          
          // Handle the message with the selected bot
          await handleMessage(bot, message, targetChannel);
          console.log(`Bot ${botIndex + 1} (${bot.user.tag}) successfully sent message for user: ${message.author.tag}`);
        } catch (error) {
          console.error(`Error having Bot ${botIndex + 1} send the message:`, error);
        }
      } catch (error) {
        console.error('Error in messageCreate handler:', error);
      }
    });
    
    console.log(`Message listener set up on ${mainClient.user.tag}`);
  } else {
    console.error('No bot clients ready to set up message listener');
  }
}, 5000); // Wait 5 seconds for bots to initialize

// Function to handle message replication
async function handleMessage(bot, message, targetChannel) {
  try {
    console.log(`Handling message: "${message.content.substring(0, 30)}${message.content.length > 30 ? '...' : ''}"`);
    
    // Handle replies
    if (message.reference && message.reference.messageId) {
      console.log('This is a reply message');
      try {
        const refMessage = await message.channel.messages.fetch(message.reference.messageId);
        console.log(`Found reference message: "${refMessage.content.substring(0, 30)}${refMessage.content.length > 30 ? '...' : ''}"`);
        
        const similarMessages = await targetChannel.messages.fetch({ limit: 50 });
        console.log(`Fetched ${similarMessages.size} messages from target channel to find similar message`);
        
        const similarMessage = similarMessages.find((msg) => 
          refMessage.content.toLowerCase().includes(msg.content.toLowerCase())
        );
        
        if (similarMessage) {
          console.log(`Found similar message in target channel, replying to it`);
          await similarMessage.reply({
            content: message.content,
            allowedMentions: { parse: ['users'] },
          });
          console.log('Reply sent successfully');
        } else {
          console.log(`No similar message found, sending as normal message`);
          await targetChannel.send({
            content: message.content,
            files: message.attachments.map((attachment) => attachment.url),
          });
          console.log('Normal message sent successfully');
        }
      } catch (error) {
        console.error('Error handling reply:', error);
        // Fallback to normal message if reply handling fails
        await targetChannel.send({
          content: message.content,
          files: message.attachments.map((attachment) => attachment.url),
        });
      }
    } else {
      // Normal message
      console.log('Sending normal message');
      await targetChannel.send({
        content: message.content,
        files: message.attachments.map((attachment) => attachment.url),
      });
      console.log('Normal message sent successfully');
    }
  } catch (error) {
    console.error('Error in handleMessage:', error);
    throw error; // Re-throw to be caught by the caller
  }
}

// Handle process termination
process.on('SIGINT', () => {
  console.log('Disconnecting all bots...');
  botClients.forEach(client => client.destroy());
  process.exit(0);
});